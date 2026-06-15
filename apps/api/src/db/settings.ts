import { eq } from 'drizzle-orm'
import type { LlmProviderConfig, LlmProviderType } from '@workflow-radar/llm'
import type { WorkflowGraphStorageRow } from '../../../../packages/shared/src/types'
import { deserializeWorkflowGraph } from '@workflow-radar/workflow-core'
import { getCaseConnection } from './case-lifecycle'
import { settings, workflowGraphs } from './schema'
import { deleteSecretValue, getSecretValue, setSecretValue } from '../secrets'

const COMMON_SYSTEMS_SETTING_ID = 'common_systems'
const LLM_PROVIDER_SETTING_ID = 'llm_provider_config'
const OPENAI_API_KEY_SECRET_ID = 'llm_provider_openai_api_key'

const allowedLlmProviders: LlmProviderType[] = ['ollama', 'openai-compatible']

function parseJsonArray(raw: string | null): unknown[] {
  if (!raw) {
    return []
  }

  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonValue(raw: string | null): unknown | null {
  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function extractNodeSystems(row: WorkflowGraphStorageRow): string[] {
  const graph = deserializeWorkflowGraph(row)
  if (!graph) {
    return []
  }

  return graph.nodes.flatMap((node) => (node.systems ?? []).filter((system) => system.trim().length > 0))
}

function normalizeSystems(values: string[]): string[] {
  const deduped = new Set<string>()
  const result: string[] = []

  for (const value of values) {
    const trimmed = value.trim()
    if (!trimmed) {
      continue
    }
    const normalized = trimmed.replace(/\s+/g, ' ')
    const lower = normalized.toLowerCase()
    if (!deduped.has(lower)) {
      deduped.add(lower)
      result.push(normalized)
    }
  }

  return result
}

export async function getCommonSystems(dataRoot?: string): Promise<string[]> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db.select().from(settings).where(eq(settings.id, COMMON_SYSTEMS_SETTING_ID))
  if (rows.length === 0) {
    return []
  }

  const current = parseJsonArray(rows[0]?.value)
  return normalizeSystems(current.filter((value): value is string => typeof value === 'string'))
}

export async function upsertCommonSystems(rawSystems: string[], dataRoot?: string): Promise<string[]> {
  const now = new Date().toISOString()
  const systems = normalizeSystems(rawSystems)
  const { db } = await getCaseConnection(dataRoot)

  await db
    .insert(settings)
    .values({
      id: COMMON_SYSTEMS_SETTING_ID,
      value: JSON.stringify(systems),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: settings.id,
      set: {
        value: JSON.stringify(systems),
        updatedAt: now,
      },
    })

  return systems
}

export async function getCaseUsedSystems(caseId: string, dataRoot?: string): Promise<string[]> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db.select().from(workflowGraphs).where(eq(workflowGraphs.caseId, caseId))

  const systems: string[] = []
  for (const row of rows) {
    systems.push(...extractNodeSystems(row))
  }

  return normalizeSystems(systems)
}

export async function getCaseSystemSuggestions({
  caseId,
  query,
  dataRoot,
}: {
  caseId: string
  query?: string
  dataRoot?: string
}): Promise<string[]> {
  const [commonSystems, caseSystems] = await Promise.all([
    getCommonSystems(dataRoot),
    getCaseUsedSystems(caseId, dataRoot),
  ])

  const result = normalizeSystems([...commonSystems, ...caseSystems])
  const trimmedQuery = query?.trim().toLowerCase()
  if (!trimmedQuery) {
    return result.sort((a, b) => a.localeCompare(b))
  }

  return result.filter((system) => system.toLowerCase().includes(trimmedQuery)).sort((a, b) => a.localeCompare(b))
}

export function isValidLlmProvider(provider: unknown): provider is LlmProviderType {
  return typeof provider === 'string' && allowedLlmProviders.includes(provider as LlmProviderType)
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/$/, '')
}

export async function getLlmProviderConfig(dataRoot?: string): Promise<LlmProviderConfig | null> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db.select().from(settings).where(eq(settings.id, LLM_PROVIDER_SETTING_ID))
  if (rows.length === 0) {
    return null
  }

  const raw = parseJsonValue(rows[0]?.value)
  if (!raw || typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }

  const candidate = raw as Record<string, unknown>
  const provider = candidate.provider
  const baseUrl = candidate.baseUrl
  const model = candidate.model
  const apiKey = candidate.apiKey

  if (!isValidLlmProvider(provider) || typeof baseUrl !== 'string' || typeof model !== 'string') {
    return null
  }

  const config: LlmProviderConfig = {
    provider,
    baseUrl: normalizeBaseUrl(baseUrl),
    model: model.trim(),
  }

  if (provider === 'openai-compatible') {
    const decryptedApiKey = await getSecretValue(OPENAI_API_KEY_SECRET_ID, dataRoot)
    if (typeof decryptedApiKey === 'string' && decryptedApiKey.length > 0) {
      config.apiKey = decryptedApiKey
    } else if (typeof apiKey === 'string' && apiKey.trim().length > 0) {
      config.apiKey = apiKey.trim()
    }
  }

  return config
}

export async function upsertLlmProviderConfig(
  config: LlmProviderConfig,
  dataRoot?: string,
): Promise<LlmProviderConfig> {
  const provider = config.provider
  if (!isValidLlmProvider(config.provider)) {
    throw new Error('Invalid LLM provider')
  }

  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const model = config.model.trim()
  if (!baseUrl || !model) {
    throw new Error('Invalid LLM provider config')
  }

  const now = new Date().toISOString()
  const { db } = await getCaseConnection(dataRoot)
  const baseConfig: Omit<LlmProviderConfig, 'apiKey'> = {
    provider,
    baseUrl,
    model,
  }

  const responseConfig: LlmProviderConfig = { ...baseConfig, apiKey: undefined }
  let apiKey = ''

  if (provider === 'openai-compatible') {
    apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : ''
    if (!apiKey) {
      throw new Error('apiKey is required for openai-compatible provider')
    }

    await setSecretValue(OPENAI_API_KEY_SECRET_ID, apiKey, dataRoot)
  } else {
    await deleteSecretValue(OPENAI_API_KEY_SECRET_ID, dataRoot)
  }

  if (provider === 'openai-compatible') {
    responseConfig.apiKey = apiKey
  }

  await db
    .insert(settings)
    .values({
      id: LLM_PROVIDER_SETTING_ID,
      value: JSON.stringify(baseConfig),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: settings.id,
      set: {
        value: JSON.stringify(baseConfig),
        updatedAt: now,
      },
    })

  return responseConfig
}

export const getSystemSuggestions = getCaseSystemSuggestions
