import { Hono } from 'hono'
import { desc, eq } from 'drizzle-orm'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createHealthPayload } from './health'
import { demoPrompts } from './demo-prompts'
import type { CaseCreateInput, CasePatchInput } from './db/case-lifecycle'
import {
  calculateFrictionScore,
  calculateWorkflowTiming,
  detectReworkLoops,
  isWorkflowGraph,
  parseWorkflowOutline,
  summarizeCasePainFlags,
} from '@workflow-radar/workflow-core'
import {
  createCase,
  getCaseConnection,
  getCaseById,
  listCases,
  searchCases,
  patchCase,
  getCaseWorkflowGraph,
  upsertCaseWorkflowGraph,
  createRevisionSuggestion,
  listRevisionSuggestions,
  updateRevisionSuggestion,
  permanentDeleteCase,
  softDeleteCase,
  restoreCase,
} from './db/case-lifecycle'
import {
  getCaseSystemSuggestions,
  getCommonSystems,
  getLlmProviderConfig,
  upsertCommonSystems,
  upsertLlmProviderConfig,
} from './db/settings'
import { llmComparisons, settings } from './db/schema'
import { getCaseCompletionGates } from './completion-gates'
import { resolveDataRoot } from './data-root'
import type { LlmProviderConfig } from '@workflow-radar/llm'
import type { WorkflowCase } from '../../../packages/shared/src/types'
import {
  buildCaseMarkdownExport,
  type LlmComparisonExport,
  type RadarComparisonExport,
  type CaseMarkdownExportInput,
} from '../../../packages/export/src/index'

export interface ApiError {
  code: string
  message: string
  requestId?: string
}

export interface ErrorResponse {
  error: ApiError
}

export const app = new Hono()
app.use(
  '/api/*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type'],
  }),
)
const caseAllowedModes = new Set(['training', 'interview'])
const caseAllowedStatuses = new Set(['draft', 'complete', 'deleted'])
const caseAllowedSources = new Set(['custom', 'demo', 'imported'])
const caseAllowedFrequencies = new Set(['daily', 'weekly', 'monthly', 'irregular'])
const BACKUP_RETENTION_LIMIT = 7

export type BackupMode = 'manual' | 'scheduled'

export interface BackupResult {
  mode: BackupMode
  backupId: string
  path: string
  caseCount: number
}

function buildBackupId(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '_')
}

export interface RunBackupParams {
  mode: BackupMode
  includeDeleted?: boolean
  now?: Date
  root?: string
}

export interface RunBackupPayload {
  backup: BackupResult
}

export async function runBackup({
  mode,
  includeDeleted = false,
  now = new Date(),
  root = resolveDataRoot(),
}: RunBackupParams): Promise<RunBackupPayload> {
  const backupId = buildBackupId(now)
  const batchDir = path.join(root, 'backups', mode, backupId)

  mkdirSync(batchDir, { recursive: true })

  const sourceCases = await listCases(includeDeleted)
  const caseSummaries: Array<{
    id: string
    mode: string
    status: string
    source: string
    title: string
    createdAt: string
    updatedAt: string
  }> = []

  const casesMarkdown: string[] = []
  for (const listedCase of sourceCases) {
    const caseRecord = await getCaseById(listedCase.id)
    if (!caseRecord) {
      continue
    }

    const radar = buildExportRadarPayload(caseRecord)
    const llmComparison = await getLatestLlmComparison(caseRecord.id)
    const revisionSuggestions = (await listRevisionSuggestions(caseRecord.id)).filter((item) => item.content.trim().length > 0)

    caseSummaries.push({
      id: caseRecord.id,
      mode: caseRecord.mode,
      status: caseRecord.status,
      source: caseRecord.source,
      title: caseRecord.title,
      createdAt: caseRecord.createdAt,
      updatedAt: caseRecord.updatedAt,
    })

    casesMarkdown.push(
      buildCaseMarkdownExport({
        caseRecord,
        workflowGraph: caseRecord.workflowGraph,
        radar,
        llmComparison,
        revisionSuggestions: revisionSuggestions.map((item) => ({
          id: item.id,
          source: item.source,
          content: item.content,
          status: item.status,
          note: item.note ?? '',
          createdAt: item.createdAt,
        })),
        includeLlmCompare: true,
      }),
    )
  }

  const dbSource = path.join(root, 'data', 'workflow-radar.db')
  cpSync(dbSource, path.join(batchDir, 'workflow-radar.db'))

  const { db } = await getCaseConnection()
  const settingRows = await db.select().from(settings)
  const casesJsonPath = path.join(batchDir, 'cases.json')
  const casesMarkdownPath = path.join(batchDir, 'cases.md')
  const settingsJsonPath = path.join(batchDir, 'settings.json')
  const manifestPath = path.join(batchDir, 'manifest.json')

  writeFileSync(
    casesJsonPath,
    JSON.stringify(
      {
        generatedAt: now.toISOString(),
        includeDeleted,
        items: caseSummaries,
      },
      null,
      2,
    ),
    'utf8',
  )
  writeFileSync(casesMarkdownPath, casesMarkdown.join('\n\n---\n\n'), 'utf8')
  writeFileSync(settingsJsonPath, JSON.stringify(settingRows, null, 2), 'utf8')
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        mode,
        generatedAt: now.toISOString(),
        backupId,
        caseCount: caseSummaries.length,
      },
      null,
      2,
    ),
    'utf8',
  )

  const backupsRoot = path.join(root, 'backups', mode)
  const candidateDirs = readdirSync(backupsRoot)
    .filter((name) => name !== backupId)
    .filter((name) => /^\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}_\d{3}Z$/.test(name))
    .sort()
    .reverse()
  if (candidateDirs.length >= BACKUP_RETENTION_LIMIT) {
    const removedDirs = candidateDirs.slice(BACKUP_RETENTION_LIMIT - 1)
    for (const dir of removedDirs) {
      rmSync(path.join(backupsRoot, dir), { recursive: true, force: true })
    }
  }

  return {
    backup: {
      mode,
      backupId,
      path: batchDir,
      caseCount: caseSummaries.length,
    },
  }
}

function buildProviderRequest(config: LlmProviderConfig, interviewNotes: string) {
  const normalizedBaseUrl = config.baseUrl.trim().replace(/\/$/, '')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  if (config.provider === 'ollama') {
    return {
      method: 'POST' as const,
      url: `${normalizedBaseUrl}/api/chat`,
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: '你是流程觀察分析助手。' },
          { role: 'user', content: interviewNotes },
        ],
        stream: false,
      }),
    }
  }

  if (config.provider === 'openai-compatible') {
    headers.Authorization = `Bearer ${config.apiKey ?? ''}`

    return {
      method: 'POST' as const,
      url: `${normalizedBaseUrl}/v1/chat/completions`,
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: '你是流程觀察分析助手。' },
          { role: 'user', content: interviewNotes },
        ],
      }),
    }
  }

  throw new Error(`Unsupported provider: ${config.provider}`)
}

function extractTextFromPayload(payload: unknown): string {
  if (typeof payload === 'string') {
    return payload.trim()
  }
  if (!payload || typeof payload !== 'object') {
    return ''
  }

  const anyPayload = payload as Record<string, unknown>
  if (typeof anyPayload.message === 'string') {
    return anyPayload.message.trim()
  }

  if (typeof anyPayload.content === 'string') {
    return anyPayload.content.trim()
  }

  const firstChoice = Array.isArray(anyPayload.choices) ? anyPayload.choices[0] : null
  if (firstChoice && typeof firstChoice === 'object') {
    const message = (firstChoice as { message?: unknown }).message
    if (message && typeof message === 'object' && typeof (message as { content?: unknown }).content === 'string') {
      return ((message as { content?: unknown }).content as string).trim()
    }
    if (typeof (message as { content?: unknown }).content === 'string') {
      return ((message as { content?: unknown }).content as string).trim()
    }
  }

  const responseText = anyPayload.response
  if (typeof responseText === 'string') {
    return responseText.trim()
  }

  return JSON.stringify(payload).trim()
}

function parseSuggestedScore(text: string): number | undefined {
  const match = text.match(/(?:suggested\s*score|建議分數|score)[:：]?\s*(\d{1,3})/i)
  if (!match) {
    return undefined
  }

  const parsed = Number.parseInt(match[1] ?? '', 10)
  if (Number.isNaN(parsed)) {
    return undefined
  }

  if (parsed < 0) {
    return 0
  }

  if (parsed > 100) {
    return 100
  }

  return parsed
}

function buildLlmStructuredAnalysis(payload: unknown): {
  summary: string
  keyInsights: string[]
  suggestedScore?: number
} {
  const text = extractTextFromPayload(payload)
  if (!text) {
    throw new Error('LLM response missing analyzable text')
  }

  const suggestedScore = parseSuggestedScore(text)
  const keyInsights = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  return {
    summary: text,
    keyInsights,
    ...(suggestedScore === undefined ? {} : { suggestedScore }),
  }
}

function dedupeList(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))]
}

function parseLlmComparisonPayload(raw: string): LlmComparisonExport['analysis'] | undefined {
  try {
    const parsed = JSON.parse(raw) as {
      summary?: unknown
      keyInsights?: unknown
      suggestedScore?: unknown
    }

    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : ''
    if (!summary) {
      return undefined
    }

    const keyInsights = Array.isArray(parsed.keyInsights)
      ? parsed.keyInsights.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim())
      : []

    return {
      summary,
      keyInsights,
      suggestedScore: typeof parsed.suggestedScore === 'number' ? parsed.suggestedScore : undefined,
    }
  } catch {
    return raw.trim().length > 0 ? raw.trim() : undefined
  }
}

function buildExportRadarPayload(caseRecord: WorkflowCase): RadarComparisonExport {
  const workflowGraph = caseRecord.workflowGraph
  const gates = getCaseCompletionGates(caseRecord)
  if (caseRecord.mode === 'interview' || !gates.training.isSatisfied || !workflowGraph) {
    return {
      scoreLocked: true,
      scoreAvailable: false,
      missingRequirements: caseRecord.mode === 'interview' ? gates.interview.missingRequirements : gates.training.missingRequirements,
    } satisfies RadarComparisonExport
  }

  const score = calculateFrictionScore(workflowGraph, caseRecord.frequency)
  const timing = calculateWorkflowTiming(workflowGraph)
  return {
    scoreLocked: false,
    scoreAvailable: true,
    score: score.score,
    scoreExplanation: {
      summary:
        'Friction Score 代表流程摩擦程度，節點數、系統交互、切換窗/資料傳遞、判斷複雜度、耗時、頻率與返工情境越高，分數通常越高。',
      formula: score.formula,
      componentBreakdown: {
        ...score.components,
        totalNodeMinutes: score.detail.totalMinutes,
      },
    },
    timings: {
      totalMinutes: timing.totalMinutes,
      longestPathMinutes: timing.longestPathMinutes,
    },
    missingRequirements: [],
  } satisfies RadarComparisonExport
}

async function getLatestLlmComparison(caseId: string): Promise<LlmComparisonExport | undefined> {
  const { db } = await getCaseConnection()
  const rows = await db
    .select()
    .from(llmComparisons)
    .where(eq(llmComparisons.caseId, caseId))
    .orderBy(desc(llmComparisons.updatedAt))
    .limit(1)

  if (rows.length === 0 || !rows[0]) {
    return undefined
  }

  const row = rows[0]
  return {
    status: row.status,
    provider: row.provider ?? undefined,
    officialScore: row.officialScore ?? undefined,
    llmSuggestedScore: row.llmSuggestedScore ?? undefined,
    scoreDiff:
      row.officialScore === null || row.llmSuggestedScore === null ? undefined : row.llmSuggestedScore - row.officialScore,
    analysis: row.analysis ? parseLlmComparisonPayload(row.analysis) : undefined,
  }
}

async function upsertLlmComparison(
  caseId: string,
  params: {
    provider: string
    officialScore?: number
    llmSuggestedScore?: number
    analysis: string
    status: 'pending' | 'ready' | 'failed'
  },
) {
  const { db } = await getCaseConnection()
  const now = new Date().toISOString()
  const existing = await db.select({ id: llmComparisons.id }).from(llmComparisons).where(eq(llmComparisons.caseId, caseId))

  if (existing.length > 0) {
    await db
      .update(llmComparisons)
      .set({
        provider: params.provider,
        officialScore: params.officialScore,
        llmSuggestedScore: params.llmSuggestedScore,
        analysis: params.analysis,
        status: params.status,
        updatedAt: now,
      })
      .where(eq(llmComparisons.caseId, caseId))
  } else {
    await db.insert(llmComparisons).values({
      id: randomUUID(),
      caseId,
      provider: params.provider,
      officialScore: params.officialScore,
      llmSuggestedScore: params.llmSuggestedScore,
      analysis: params.analysis,
      status: params.status,
      createdAt: now,
      updatedAt: now,
    })
  }

  const scoreDiff =
    params.officialScore === undefined || params.llmSuggestedScore === undefined
      ? undefined
      : params.llmSuggestedScore - params.officialScore

  return {
    caseId,
    provider: params.provider,
    officialScore: params.officialScore,
    llmSuggestedScore: params.llmSuggestedScore,
    scoreDiff,
    status: params.status,
    analysis: params.analysis,
    updatedAt: now,
  }
}

app.get('/health', (c) => {
  return c.json(createHealthPayload(c.env ?? {}))
})

app.get('/api/health', (c) => {
  return c.json(createHealthPayload(c.env ?? {}))
})

app.get('/api/diagnostics', async (c) => {
  const root = resolveDataRoot()
  const databasePath = path.join(root, 'data', 'workflow-radar.db')
  const backupsRoot = path.join(root, 'backups')

  const readLatestBackup = (mode: 'manual' | 'scheduled') => {
    const dir = path.join(backupsRoot, mode)
    if (!existsSync(dir)) {
      return { latest: null, count: 0 }
    }

    const backupIds = readdirSync(dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}T\d{2}_\d{2}_\d{2}_\d{3}Z$/.test(name))
      .sort()
      .reverse()

    if (backupIds.length === 0) {
      return { latest: null, count: 0 }
    }

    return {
      latest: backupIds[0] ?? null,
      count: backupIds.length,
      path: path.join(dir, backupIds[0]!),
    }
  }

  const provider = await getLlmProviderConfig()

  return c.json({
    diagnostics: {
      sqlite: {
        root,
        databasePath,
        exists: existsSync(databasePath),
      },
      backups: {
        root: backupsRoot,
        manual: readLatestBackup('manual'),
        scheduled: readLatestBackup('scheduled'),
      },
      llm: {
        provider,
        configured: provider !== null,
      },
    },
  })
})

app.get('/api/cases', async (c) => {
  const search = c.req.query('q')?.trim()
  const includeDeleted = c.req.query('includeDeleted') === 'true'
  const cases = search ? await searchCases(search, includeDeleted) : await listCases(includeDeleted)
  return c.json({ items: cases })
})

app.get('/api/demo-prompts', (c) => {
  return c.json({ items: demoPrompts })
})

app.post('/api/cases', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Partial<Record<string, unknown>>
  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  const interviewNotes = typeof body?.interviewNotes === 'string' ? body.interviewNotes.trim() : ''
  const mode = typeof body?.mode === 'string' ? body.mode : 'interview'

  if (!title || !interviewNotes) {
    throw new HTTPException(400, { message: 'title and interviewNotes are required' })
  }
  if (!caseAllowedModes.has(mode)) {
    throw new HTTPException(400, { message: 'mode must be training or interview' })
  }

  const source =
    typeof body.source === 'string' && caseAllowedSources.has(body.source)
      ? (body.source as CaseCreateInput['source'])
      : 'custom'

  const caseRecord = await createCase({
    mode: mode as CaseCreateInput['mode'],
    title,
    interviewNotes,
    source,
    industry: typeof body.industry === 'string' ? body.industry : undefined,
    role: typeof body.role === 'string' ? body.role : undefined,
    frequency: typeof body.frequency === 'string' && caseAllowedFrequencies.has(body.frequency)
      ? (body.frequency as CaseCreateInput['frequency'])
      : undefined,
    workflowOutline: typeof body.workflowOutline === 'string' ? body.workflowOutline : undefined,
    tags: Array.isArray(body.tags) ? body.tags.filter((value): value is string => typeof value === 'string') : undefined,
    category: typeof body.category === 'string' ? body.category : undefined,
  })

  return c.json(caseRecord, 201)
})

app.post('/api/cases/from-demo', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Partial<Record<string, unknown>>
  const demoId = typeof body?.demoId === 'string' ? body.demoId.trim() : ''
  const selectedPrompt = demoPrompts.find((prompt) => prompt.id === demoId)

  if (!selectedPrompt) {
    throw new HTTPException(400, { message: 'demoId is required' })
  }

  const caseRecord = await createCase({
    mode: selectedPrompt.defaultMode,
    title: selectedPrompt.title,
    interviewNotes: selectedPrompt.interviewNotes,
    source: 'demo',
    tags: [],
  })

  return c.json(caseRecord, 201)
})

app.get('/api/cases/:id', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }
  return c.json(caseRecord)
})

app.patch('/api/cases/:id', async (c) => {
  const caseId = c.req.param('id')
  const body = (await c.req.json().catch(() => null)) as Partial<Record<string, unknown>>

  if (!body || typeof body !== 'object') {
    throw new HTTPException(400, { message: 'Invalid payload' })
  }

  const mode = typeof body.mode === 'string' ? body.mode : undefined
  const status = typeof body.status === 'string' ? body.status : undefined
  const source = typeof body.source === 'string' ? body.source : undefined
  const frequency = typeof body.frequency === 'string' ? body.frequency : undefined

  if (mode !== undefined && !caseAllowedModes.has(mode)) {
    throw new HTTPException(400, { message: 'Invalid mode' })
  }
  if (status !== undefined && !caseAllowedStatuses.has(status)) {
    throw new HTTPException(400, { message: 'Invalid status' })
  }
  if (source !== undefined && !caseAllowedSources.has(source)) {
    throw new HTTPException(400, { message: 'Invalid source' })
  }
  if (frequency !== undefined && !caseAllowedFrequencies.has(frequency)) {
    throw new HTTPException(400, { message: 'Invalid frequency' })
  }

  const payload: CasePatchInput = {}
  if (typeof body.title === 'string') payload.title = body.title.trim()
  if (mode !== undefined) payload.mode = mode as CasePatchInput['mode']
  if (status !== undefined) payload.status = status as CasePatchInput['status']
  if (source !== undefined) payload.source = source as CasePatchInput['source']
  if (typeof body.industry === 'string') payload.industry = body.industry
  if (typeof body.role === 'string') payload.role = body.role
  if (frequency !== undefined) payload.frequency = frequency as CasePatchInput['frequency']
  if (typeof body.interviewNotes === 'string') payload.interviewNotes = body.interviewNotes
  if (typeof body.workflowOutline === 'string') payload.workflowOutline = body.workflowOutline
  if (Array.isArray(body.tags)) payload.tags = body.tags.filter((value): value is string => typeof value === 'string')
  if (typeof body.category === 'string') payload.category = body.category

  const updated = await patchCase(caseId, payload)
  if (!updated) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  return c.json(updated)
})

app.delete('/api/cases/:id', async (c) => {
  const caseId = c.req.param('id')
  const permanent = c.req.query('permanent') === 'true'

  if (permanent) {
    const deleted = await permanentDeleteCase(caseId)
    if (!deleted) {
      throw new HTTPException(404, { message: `Case ${caseId} not found` })
    }
    return c.body(null, 204)
  }

  const deleted = await softDeleteCase(caseId)
  if (!deleted) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }
  return c.body(null, 204)
})

app.post('/api/cases/:id/restore', async (c) => {
  const caseId = c.req.param('id')
  const restored = await restoreCase(caseId)
  if (!restored) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }
  return c.json(restored)
})

app.get('/api/settings/common-systems', async (c) => {
  const items = await getCommonSystems()
  return c.json({ items })
})

app.get('/api/settings/llm-provider', async (c) => {
  const config = await getLlmProviderConfig()
  return c.json({ config })
})

app.put('/api/settings/llm-provider', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Partial<LlmProviderConfig> | null
  if (!body || typeof body.provider !== 'string' || typeof body.baseUrl !== 'string' || typeof body.model !== 'string') {
    throw new HTTPException(400, { message: 'provider, baseUrl, and model are required' })
  }

  try {
    const saved = await upsertLlmProviderConfig({
      provider: body.provider,
      baseUrl: body.baseUrl,
      model: body.model,
      apiKey: body.provider === 'openai-compatible' ? body.apiKey : undefined,
    })
    return c.json({ config: saved })
  } catch (error) {
    if (error instanceof Error && error.message === 'SECRETS_KEY_REQUIRED') {
      return c.json(
        {
          error: {
            code: 'SECRETS_KEY_REQUIRED',
            message: 'SECRETS_KEY is required for OpenAI-compatible provider',
          },
        },
        400,
      )
    }

    if (error instanceof Error && error.message.startsWith('Invalid')) {
      throw new HTTPException(400, { message: error.message })
    }
    if (error instanceof Error && error.message.startsWith('apiKey')) {
      throw new HTTPException(400, { message: error.message })
    }
    throw new HTTPException(400, { message: 'Invalid provider config' })
  }
})

app.post('/api/workflow/parse-outline', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { outline?: unknown } | null
  if (!body || typeof body.outline !== 'string') {
    return c.json(
      {
        error: {
          code: 'INVALID_INPUT',
          message: 'outline is required',
        },
      },
      400,
    )
  }

  const result = parseWorkflowOutline(body.outline)
  if (!result.ok) {
    return c.json({ error: result.error }, 400)
  }

  return c.json({ workflowGraph: result.workflowGraph })
})

app.put('/api/settings/common-systems', async (c) => {
  const body = (await c.req.json().catch(() => null)) as Partial<{ systems: unknown[] }> | null
  if (!body || !Array.isArray(body.systems) || body.systems.some((value) => typeof value !== 'string')) {
    throw new HTTPException(400, { message: 'systems must be an array of strings' })
  }

  const systems = body.systems.filter((value): value is string => typeof value === 'string')
  const items = await upsertCommonSystems(systems)
  return c.json({ items })
})

app.get('/api/cases/:id/system-suggestions', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const query = c.req.query('q')
  const items = await getCaseSystemSuggestions({ caseId, query })
  return c.json({ caseId, items })
})

app.get('/api/cases/:id/revision-suggestions', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const items = await listRevisionSuggestions(caseId)
  return c.json({ caseId, items })
})

app.post('/api/cases/:id/revision-suggestions', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const body = (await c.req.json().catch(() => null)) as {
    source?: string
    content?: string
    note?: string
    status?: 'pending' | 'accepted' | 'rejected'
  } | null

  if (!body || typeof body.source !== 'string' || typeof body.content !== 'string') {
    throw new HTTPException(400, { message: 'source and content are required' })
  }

  const suggestion = await createRevisionSuggestion(caseId, {
    source: body.source,
    content: body.content,
    note: body.note,
    status: body.status,
  })

  return c.json({ suggestion }, 201)
})

app.patch('/api/cases/:id/revision-suggestions/:suggestionId', async (c) => {
  const caseId = c.req.param('id')
  const suggestionId = c.req.param('suggestionId')
  const caseRecord = await getCaseById(caseId)

  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const body = (await c.req.json().catch(() => null)) as {
    status?: 'pending' | 'accepted' | 'rejected'
    note?: string
  } | null

  if (!body || (body.status === undefined && body.note === undefined)) {
    throw new HTTPException(400, { message: 'status or note is required' })
  }

  if (body.status !== undefined && body.status !== 'pending' && body.status !== 'accepted' && body.status !== 'rejected') {
    throw new HTTPException(400, { message: 'status is invalid' })
  }

  const suggestion = await updateRevisionSuggestion(caseId, suggestionId, {
    status: body.status,
    note: body.note,
  })

  if (!suggestion) {
    throw new HTTPException(404, { message: `Revision suggestion ${suggestionId} not found` })
  }

  return c.json({ suggestion })
})

app.get('/api/cases/:id/workflow-graph', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const workflowGraph = await getCaseWorkflowGraph(caseId)
  if (!workflowGraph) {
    return c.json({ workflowGraph: null })
  }

  return c.json({ workflowGraph })
})

app.get('/api/cases/:id/radar-analysis', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)

  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const gates = getCaseCompletionGates(caseRecord)
  const graph = caseRecord.workflowGraph

  if (!graph) {
    return c.json({
      caseId: caseRecord.id,
      mode: caseRecord.mode,
      completionGates: gates,
      scoreLocked: true,
      scoreAvailable: false,
      scoreExplanation: {
        summary: '尚未輸入完整訓練流程，Radar 分析尚未解鎖。',
        formula: '',
        componentBreakdown: {},
      },
      timings: {
        totalMinutes: 0,
        longestPathMinutes: 0,
      },
      painPoints: {
        duplicateNodes: [],
        reworkNodes: [],
        missingInputNodes: [],
      },
      reworkLoops: [],
      missingRequirements: gates.training.isSatisfied ? [] : gates.training.missingRequirements,
    })
  }

  const scoreLocked = caseRecord.mode === 'interview' || !gates.training.isSatisfied
  const reworkLoops = detectReworkLoops(graph)
  const timing = calculateWorkflowTiming(graph)
  const painPoints = summarizeCasePainFlags(graph)

  if (scoreLocked) {
    return c.json({
      caseId: caseRecord.id,
      mode: caseRecord.mode,
      completionGates: gates,
      scoreLocked: true,
      scoreAvailable: false,
      scoreExplanation: {
        summary:
          caseRecord.mode === 'interview'
            ? '訪談模式下不顯示正式分數，請先補齊訪談摘要後使用 Draft 匯出。'
            : '訓練案例尚未滿足完成條件，Radar 分析已鎖定。',
        formula: '',
        componentBreakdown: {},
      },
      timings: timing,
      painPoints,
      reworkLoops,
      missingRequirements: caseRecord.mode === 'interview' ? gates.interview.missingRequirements : gates.training.missingRequirements,
    })
  }

  const score = calculateFrictionScore(graph, caseRecord.frequency)

  return c.json({
    caseId: caseRecord.id,
    mode: caseRecord.mode,
    completionGates: gates,
    scoreLocked: false,
    scoreAvailable: true,
    score: score.score,
    scoreExplanation: {
      summary:
        'Friction Score 代表流程摩擦程度，節點數、系統交互、切換窗/資料傳遞、判斷複雜度、耗時、頻率與返工情境越高，分數通常越高。',
      formula: score.formula,
      componentBreakdown: {
        ...score.components,
        totalNodeMinutes: score.detail.totalMinutes,
      },
    },
    timings: {
      totalMinutes: timing.totalMinutes,
      longestPathMinutes: timing.longestPathMinutes,
    },
    painPoints,
    reworkLoops,
    missingRequirements: [],
  })
})

app.post('/api/cases/:id/llm-compare', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  if (caseRecord.status !== 'complete') {
    return c.json(
      {
        error: {
          code: 'MANUAL_COMPLETION_REQUIRED',
          message: '請先將案例標為 complete 後，再執行 LLM Compare。',
        },
      },
      409,
    )
  }

  const providerConfig = await getLlmProviderConfig()
  if (!providerConfig) {
    return c.json(
      {
        error: {
          code: 'LLM_PROVIDER_NOT_CONFIGURED',
          message: '請先設定 LLM Provider。',
        },
      },
      400,
    )
  }

  if (!providerConfig.provider || !providerConfig.baseUrl || !providerConfig.model) {
    return c.json(
      {
        error: {
          code: 'LLM_PROVIDER_NOT_CONFIGURED',
          message: '請先設定 LLM Provider。',
        },
      },
      400,
    )
  }

  try {
    const request = buildProviderRequest(providerConfig, caseRecord.interviewNotes)
    const providerResponse = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    })

    if (!providerResponse.ok) {
      return c.json(
        {
          error: {
            code: 'LLM_PROVIDER_ERROR',
            message: `LLM 服務回應異常（${providerResponse.status}）。`,
          },
        },
        502,
      )
    }

    const payload = await providerResponse.json().catch(() => null)
    if (!payload) {
      return c.json(
        {
          error: {
            code: 'LLM_PROVIDER_INVALID_RESPONSE',
            message: 'LLM 回應格式不正確。',
          },
        },
        502,
          )
    }

    const structuredAnalysis = buildLlmStructuredAnalysis(payload)
    const graph = caseRecord.workflowGraph
    const officialScore = graph ? calculateFrictionScore(graph, caseRecord.frequency).score : undefined
    const comparison = await upsertLlmComparison(caseId, {
      provider: providerConfig.provider,
      officialScore,
      llmSuggestedScore: structuredAnalysis.suggestedScore,
      analysis: JSON.stringify({
        summary: structuredAnalysis.summary,
        keyInsights: structuredAnalysis.keyInsights,
        suggestedScore: structuredAnalysis.suggestedScore,
      }),
      status: 'ready',
    })

    return c.json({
      llmCompare: comparison,
    })
  } catch (error) {
    return c.json(
      {
        error: {
          code: 'LLM_PROVIDER_ERROR',
          message: 'LLM Compare 執行失敗。',
          details: {
            reason: error instanceof Error ? error.message : 'Unknown error',
          },
        },
      },
      502,
    )
  }
})

app.get('/api/cases/:id/export/markdown', async (c) => {
  const caseId = c.req.param('id')
  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const includeLlmCompare = c.req.query('includeLlmCompare') !== 'false'
  const gates = getCaseCompletionGates(caseRecord)
  const radar = buildExportRadarPayload(caseRecord)
  const isInterviewDraft = caseRecord.mode === 'interview' && radar.scoreLocked

  if (caseRecord.mode === 'training' && (caseRecord.status !== 'complete' || radar.scoreLocked)) {
    return c.json(
      {
        error: {
          code: 'EXPORT_LOCKED',
          message: '訓練案例需標為 complete 且完成完整流程條件後，才可匯出正式 Markdown。',
          missingRequirements: dedupeList(gates.training.missingRequirements),
        },
      },
      409,
    )
  }

  const exportMissingRequirements = dedupeList([
    ...gates.interview.missingRequirements,
    ...(isInterviewDraft && caseRecord.workflowGraph === undefined ? ['WorkflowGraph'] : []),
  ])

  const llmComparison = includeLlmCompare ? await getLatestLlmComparison(caseId) : undefined
  const revisionSuggestions = (await listRevisionSuggestions(caseId)).filter((item) => item.content.trim().length > 0)

  const content = buildCaseMarkdownExport({
    caseRecord,
    workflowGraph: caseRecord.workflowGraph,
    radar,
    includeLlmCompare,
    llmComparison,
    revisionSuggestions: revisionSuggestions.map((item) => ({
      id: item.id,
      source: item.source,
      content: item.content,
      status: item.status,
      note: item.note ?? '',
      createdAt: item.createdAt,
    })),
    includeDraftWarning: isInterviewDraft,
    draftMissingRequirements: isInterviewDraft ? exportMissingRequirements : [],
  } satisfies CaseMarkdownExportInput)

  return c.text(content, 200, {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': 'no-store',
  })
})

app.post('/api/backups/run', async (c) => {
  const includeDeleted = c.req.query('includeDeleted') === 'true'
  const mode = c.req.query('mode') === 'scheduled' ? 'scheduled' : 'manual'

  return c.json(
    await runBackup({
      mode,
      includeDeleted,
    }),
  )
})

app.put('/api/cases/:id/workflow-graph', async (c) => {
  const caseId = c.req.param('id')
  const body = (await c.req.json().catch(() => null)) as {
    workflowGraph?: unknown
  } | null

  if (!body || !body.workflowGraph || !isWorkflowGraph(body.workflowGraph)) {
    throw new HTTPException(400, { message: 'workflowGraph is required' })
  }

  const caseRecord = await getCaseById(caseId)
  if (!caseRecord) {
    throw new HTTPException(404, { message: `Case ${caseId} not found` })
  }

  const workflowGraph = await upsertCaseWorkflowGraph(caseId, body.workflowGraph)
  if (!workflowGraph) {
    throw new HTTPException(500, { message: `Failed to save workflow graph for case ${caseId}` })
  }

  return c.json({ workflowGraph })
})

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json(
      {
        error: {
          code: err.status.toString(),
          message: err.message,
          requestId: c.req.header('x-request-id') ?? undefined,
        },
      } satisfies ErrorResponse,
      err.status,
    )
  }

  return c.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId: c.req.header('x-request-id') ?? undefined,
      },
    } satisfies ErrorResponse,
    500,
  )
})
