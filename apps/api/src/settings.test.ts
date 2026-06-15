import { mkdtempSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import os from 'node:os'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { app } from './app'
import { getCaseConnection, resetCaseConnectionCache } from './db/case-lifecycle'
import { workflowGraphs, settings } from './db/schema'

let tempRoot: string

describe('common systems settings', () => {
  beforeEach(() => {
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-systems-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('stores and returns global common systems', async () => {
    const responseBefore = await app.request('/api/settings/common-systems')
    expect(responseBefore.status).toBe(200)
    const beforeBody = (await responseBefore.json()) as { items: string[] }
    expect(beforeBody.items).toEqual([])

    const response = await app.request('/api/settings/common-systems', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systems: ['ERP', 'CRM', '  ERP  ', 'AI Platform'],
      }),
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: string[] }
    expect(body.items).toEqual(['ERP', 'CRM', 'AI Platform'])

    const responseAfter = await app.request('/api/settings/common-systems')
    expect(responseAfter.status).toBe(200)
    const afterBody = (await responseAfter.json()) as { items: string[] }
    expect(afterBody.items).toEqual(body.items)
  })

  it('suggests combined systems from global and case workflow nodes', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'training',
        title: '採購流程案例',
        interviewNotes: '流程包含發票與出庫。',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const now = new Date().toISOString()
    const { db } = await getCaseConnection(tempRoot)
    await db.insert(workflowGraphs).values({
      id: randomUUID(),
      caseId: created.id,
      nodes: JSON.stringify([
        {
          id: 'start',
          type: 'start',
          title: '開始',
          systems: ['ERP', '倉庫系統'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ]),
      edges: JSON.stringify([]),
      layout: JSON.stringify({ start: { x: 0, y: 0 } }),
      createdAt: now,
      updatedAt: now,
    })

    await app.request('/api/settings/common-systems', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systems: ['CRM', '資料庫'],
      }),
    })

    const suggestionResponse = await app.request(`/api/cases/${created.id}/system-suggestions`)
    expect(suggestionResponse.status).toBe(200)
    const suggestionBody = (await suggestionResponse.json()) as { caseId: string; items: string[] }
    expect(suggestionBody.caseId).toBe(created.id)
    expect(suggestionBody.items).toContain('ERP')
    expect(suggestionBody.items).toContain('倉庫系統')
    expect(suggestionBody.items).toContain('CRM')

    const filteredResponse = await app.request(`/api/cases/${created.id}/system-suggestions?q=erp`)
    expect(filteredResponse.status).toBe(200)
    const filteredBody = (await filteredResponse.json()) as { items: string[] }
    expect(filteredBody.items).toEqual(['ERP'])
  })

  it('returns 400 for invalid common systems payload', async () => {
    const response = await app.request('/api/settings/common-systems', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ systems: ['ERP', 123] }),
    })
    expect(response.status).toBe(400)
  })

  it('returns 404 for missing case suggestions', async () => {
    const response = await app.request('/api/cases/not-exists-id/system-suggestions')
    expect(response.status).toBe(404)
  })
})

describe('LLM provider settings', () => {
  let originalSecretsKey: string | undefined

  beforeEach(() => {
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-llm-provider-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    originalSecretsKey = process.env.SECRETS_KEY
    process.env.SECRETS_KEY = 'test-secrets-key'
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalSecretsKey === undefined) {
      delete process.env.SECRETS_KEY
    } else {
      process.env.SECRETS_KEY = originalSecretsKey
    }
  })

  it('stores and reads Ollama provider config', async () => {
    const response = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://localhost:11434/',
        model: 'llama3',
      }),
    })
    expect(response.status).toBe(200)
    const saved = (await response.json()) as {
      config: { provider: 'ollama'; baseUrl: string; model: string; apiKey?: string }
    }
    expect(saved.config.provider).toBe('ollama')
    expect(saved.config.baseUrl).toBe('http://localhost:11434')

    const readResponse = await app.request('/api/settings/llm-provider')
    expect(readResponse.status).toBe(200)
    const read = (await readResponse.json()) as { config: { provider: 'ollama'; baseUrl: string; model: string } }
    expect(read.config).toEqual({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'llama3',
    })
  })

  it('stores and reads OpenAI-compatible provider config', async () => {
    const response = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai-compatible',
        baseUrl: 'https://api.example.com',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-secret',
      }),
    })
    expect(response.status).toBe(200)
    const saved = (await response.json()) as {
      config: { provider: 'openai-compatible'; baseUrl: string; model: string; apiKey: string }
    }
    expect(saved.config.provider).toBe('openai-compatible')
    expect(saved.config.apiKey).toBe('sk-test-secret')

    const { db } = await getCaseConnection(tempRoot)
    const rows = await db.select({ value: settings.value }).from(settings).where(eq(settings.id, 'llm_provider_config'))
    expect(rows).toHaveLength(1)
    expect(rows[0].value).not.toContain('sk-test-secret')

    const readResponse = await app.request('/api/settings/llm-provider')
    expect(readResponse.status).toBe(200)
    const readBody = (await readResponse.json()) as { config: { apiKey?: string } }
    expect(readBody.config.apiKey).toBe('sk-test-secret')
  })

  it('rejects OpenAI-compatible settings when SECRETS_KEY is missing', async () => {
    delete process.env.SECRETS_KEY
    const response = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai-compatible',
        baseUrl: 'https://api.example.com',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-secret',
      }),
    })
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: { code: string } }
    expect(body.error.code).toBe('SECRETS_KEY_REQUIRED')
  })

  it('returns 400 when LLM provider config is invalid', async () => {
    const response = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai-compatible',
        baseUrl: '',
        model: '',
      }),
    })
    expect(response.status).toBe(400)
  })
})
