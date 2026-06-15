import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { app } from './app'
import { resetCaseConnectionCache } from './db/case-lifecycle'
import { getCaseConnection } from './db/case-lifecycle'
import { llmComparisons } from './db/schema'

describe('health endpoint', () => {
  it('returns OK payload from /health', async () => {
    const response = await app.request('/health')

    expect(response.status).toBe(200)
    const body = await response.json()

    expect(body.status).toBe('ok')
    expect(typeof body.checkedAt).toBe('string')
  })

  it('returns OK payload from /api/health', async () => {
    const response = await app.request('/api/health')
    expect(response.status).toBe(200)
  })

  it('allows the web app to call API endpoints from another local origin', async () => {
    const response = await app.request('/api/health', {
      headers: {
        origin: 'http://127.0.0.1:23173',
      },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('answers browser preflight requests for JSON API calls', async () => {
    const response = await app.request('/api/cases', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://127.0.0.1:23173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    })

    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('access-control-allow-methods')).toContain('POST')
    expect(response.headers.get('access-control-allow-headers')).toContain('Content-Type')
  })
})

describe('diagnostics endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined
  let originalFetch: typeof fetch | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-diagnostics-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
    originalFetch = global.fetch
    global.fetch = originalFetch as typeof fetch
  })

  afterEach(() => {
    resetCaseConnectionCache()
    global.fetch = originalFetch as typeof fetch
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('returns sqlite and backup status with non-existing backup folders', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: '診斷資料測試案例',
        interviewNotes: '先建立資料庫再查詢診斷',
      }),
    })
    expect(createResponse.status).toBe(201)

    const diagnosticsResponse = await app.request('/api/diagnostics')
    expect(diagnosticsResponse.status).toBe(200)

    const payload = (await diagnosticsResponse.json()) as {
      diagnostics: {
        sqlite: {
          root: string
          databasePath: string
          exists: boolean
        }
        backups: {
          root: string
          manual: { latest: string | null; count: number; path?: string }
          scheduled: { latest: string | null; count: number; path?: string }
        }
        llm: {
          provider: unknown
          configured: boolean
        }
      }
    }

    expect(payload.diagnostics.sqlite.root).toBe(tempRoot)
    expect(payload.diagnostics.sqlite.databasePath).toBe(join(tempRoot, 'data', 'workflow-radar.db'))
    expect(payload.diagnostics.sqlite.exists).toBe(true)
    expect(payload.diagnostics.backups.root).toBe(join(tempRoot, 'backups'))
    expect(payload.diagnostics.backups.manual.count).toBe(0)
    expect(payload.diagnostics.backups.scheduled.count).toBe(0)
    expect(payload.diagnostics.backups.manual.latest).toBeNull()
    expect(payload.diagnostics.backups.scheduled.latest).toBeNull()
    expect(payload.diagnostics.llm.configured).toBe(false)
  })

  it('returns latest manual and scheduled backup information', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-06-15T01:02:03.321Z'))
      const manualResponse = await app.request('/api/backups/run?mode=manual', { method: 'POST' })
      expect(manualResponse.status).toBe(200)
      const manualPayload = (await manualResponse.json()) as {
        backup: { mode: string; backupId: string; path: string }
      }

      vi.setSystemTime(new Date('2026-06-15T01:03:04.111Z'))
      const scheduledResponse = await app.request('/api/backups/run?mode=scheduled', { method: 'POST' })
      expect(scheduledResponse.status).toBe(200)
      const scheduledPayload = (await scheduledResponse.json()) as {
        backup: { mode: string; backupId: string; path: string }
      }

      const diagnosticsResponse = await app.request('/api/diagnostics')
      expect(diagnosticsResponse.status).toBe(200)
      const payload = (await diagnosticsResponse.json()) as {
        diagnostics: {
          backups: {
            manual: { latest: string | null; count: number; path?: string }
            scheduled: { latest: string | null; count: number; path?: string }
          }
        }
      }

      expect(payload.diagnostics.backups.manual.count).toBe(1)
      expect(payload.diagnostics.backups.scheduled.count).toBe(1)
      expect(payload.diagnostics.backups.manual.latest).toBe('2026-06-15T01_02_03_321Z')
      expect(payload.diagnostics.backups.scheduled.latest).toBe('2026-06-15T01_03_04_111Z')
      expect(payload.diagnostics.backups.manual.path).toBe(join(tempRoot, 'backups', 'manual', manualPayload.backup.backupId))
      expect(payload.diagnostics.backups.scheduled.path).toBe(
        join(tempRoot, 'backups', 'scheduled', scheduledPayload.backup.backupId),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores non-backup folders when computing latest backup info', async () => {
    mkdirSync(join(tempRoot, 'backups', 'manual', 'legacy'), { recursive: true })
    mkdirSync(join(tempRoot, 'backups', 'scheduled', 'readme.txt'), { recursive: true })

    const diagnosticsResponse = await app.request('/api/diagnostics')
    expect(diagnosticsResponse.status).toBe(200)

    const payload = (await diagnosticsResponse.json()) as {
      diagnostics: {
        backups: {
          manual: { latest: string | null; count: number }
          scheduled: { latest: string | null; count: number }
        }
      }
    }

    expect(payload.diagnostics.backups.manual.count).toBe(0)
    expect(payload.diagnostics.backups.scheduled.count).toBe(0)
    expect(payload.diagnostics.backups.manual.latest).toBeNull()
    expect(payload.diagnostics.backups.scheduled.latest).toBeNull()
  })

  it('reports configured LLM provider when provider is saved', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    const diagnosticsResponse = await app.request('/api/diagnostics')
    expect(diagnosticsResponse.status).toBe(200)

    const payload = (await diagnosticsResponse.json()) as {
      diagnostics: {
        llm: {
          provider: {
            provider: string
            baseUrl: string
            model: string
          } | null
          configured: boolean
        }
      }
    }

    expect(payload.diagnostics.llm.configured).toBe(true)
    expect(payload.diagnostics.llm.provider?.provider).toBe('ollama')
    expect(payload.diagnostics.llm.provider?.baseUrl).toBe('http://127.0.0.1:11434')
  })
})

describe('workflow outline parser endpoint', () => {
  it('returns a workflow graph for a branch outline', async () => {
    const outline = `開始：收到報帳資料
檢查收據是否完整？
  是：填入報帳系統
  否：
    通知員工補件
    接回：檢查收據是否完整？`

    const response = await app.request('/api/workflow/parse-outline', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outline }),
    })

    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.workflowGraph.nodes.length).toBe(4)
    expect(payload.workflowGraph.edges.length).toBe(4)
    expect(payload.workflowGraph.nodes.some((node: { title: string }) => node.title === '檢查收據是否完整？')).toBe(true)
  })

  it('returns INVALID_OUTLINE when input outline is empty', async () => {
    const response = await app.request('/api/workflow/parse-outline', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outline: '' }),
    })

    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload.error.code).toBe('INVALID_OUTLINE')
  })

  it('returns RECONNECT_TARGET_NOT_FOUND for unknown target', async () => {
    const response = await app.request('/api/workflow/parse-outline', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ outline: '開始：A\n任務1\n接回：不存在的任務' }),
    })

    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload.error.code).toBe('RECONNECT_TARGET_NOT_FOUND')
  })

  it('returns DUPLICATE_NODE_TITLE when reconnect target is ambiguous', async () => {
    const response = await app.request('/api/workflow/parse-outline', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        outline: `開始：A
決定？
  是：共同節點
  否：
    共同節點
    接回：共同節點`,
      }),
    })

    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload.error.code).toBe('DUPLICATE_NODE_TITLE')
  })
})

describe('workflow graph persistence endpoints', () => {
  let tempRoot: string
  let originalRoot: string | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-graph-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('returns null workflow graph when case has not saved graph yet', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '尚未有流程圖的案例',
        interviewNotes: '測試預設行為',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const graphResponse = await app.request(`/api/cases/${created.id}/workflow-graph`)
    expect(graphResponse.status).toBe(200)
    const graphPayload = (await graphResponse.json()) as { workflowGraph: null | object }
    expect(graphPayload.workflowGraph).toBeNull()
  })

  it('saves and reads back workflow graph after upsert', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: '保存流程圖案例',
        interviewNotes: '測試保存行為',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const payload = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '開始',
            systems: ['ERP'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
          {
            id: 'task-1',
            type: 'task',
            title: '審核',
            systems: [],
            hasWindowSwitching: true,
            hasDataTransfer: true,
            requiresJudgment: true,
          },
        ],
        edges: [{ id: 'e1', from: 'start', to: 'task-1', label: '同意' }],
        layout: {
          start: { x: 0, y: 0 },
          'task-1': { x: 100, y: 0 },
        },
      },
    }

    const saveResponse = await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    })
    expect(saveResponse.status).toBe(200)
    const saved = (await saveResponse.json()) as { workflowGraph: typeof payload.workflowGraph }
    expect(saved.workflowGraph.nodes).toHaveLength(2)
    expect(saved.workflowGraph.edges).toHaveLength(1)

    const readResponse = await app.request(`/api/cases/${created.id}/workflow-graph`)
    const readPayload = (await readResponse.json()) as { workflowGraph: typeof payload.workflowGraph }
    expect(readPayload.workflowGraph).toEqual(payload.workflowGraph)
  })

  it('rejects invalid workflow graph payload', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: '錯誤流程圖案例',
        interviewNotes: '測試驗證',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const invalidResponse = await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'invalid',
              type: 'task',
              title: '',
              systems: [],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [],
          layout: {},
        },
      }),
    })
    expect(invalidResponse.status).toBe(400)
  })
})

describe('radar analysis endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-radar-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('returns locked analysis for incomplete training case', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '發票對帳',
        interviewNotes: '測試內容',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const analysisResponse = await app.request(`/api/cases/${created.id}/radar-analysis`)
    expect(analysisResponse.status).toBe(200)

    const payload = (await analysisResponse.json()) as {
      scoreLocked: boolean
      scoreAvailable: boolean
      missingRequirements: string[]
    }

    expect(payload.scoreLocked).toBe(true)
    expect(payload.scoreAvailable).toBe(false)
    expect(payload.missingRequirements).toContain('frequency')
  })

  it('returns score breakdown for complete training case', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '發票對帳',
        interviewNotes: '測試內容',
        industry: '財務',
        role: '會計',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const graphResponse = await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              estimatedMinutes: 4,
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'task',
              type: 'task',
              title: '結案',
              systems: ['ERP'],
              estimatedMinutes: 6,
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'task' }],
          layout: {
            start: { x: 0, y: 0 },
            task: { x: 120, y: 0 },
          },
        },
      }),
    })
    expect(graphResponse.status).toBe(200)

    const analysisResponse = await app.request(`/api/cases/${created.id}/radar-analysis`)
    expect(analysisResponse.status).toBe(200)

    const payload = (await analysisResponse.json()) as {
      scoreLocked: boolean
      scoreAvailable: boolean
      score: number
      scoreExplanation: {
        formula: string
        componentBreakdown: Record<string, number>
      }
      timings: { totalMinutes: number; longestPathMinutes: number }
    }

    expect(payload.scoreLocked).toBe(false)
    expect(payload.scoreAvailable).toBe(true)
    expect(payload.score).toBeGreaterThan(0)
    expect(payload.timings.totalMinutes).toBe(10)
    expect(payload.timings.longestPathMinutes).toBe(10)
    expect(payload.scoreExplanation.formula).toContain('nodeCount')
    expect(payload.scoreExplanation.componentBreakdown.totalNodeMinutes).toBe(10)
  })
})

describe('llm compare endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined
  let originalFetch: typeof fetch | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-llm-compare-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
    originalFetch = global.fetch
  })

  afterEach(() => {
    resetCaseConnectionCache()
    global.fetch = originalFetch as typeof fetch
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('rejects LLM compare when case is not manually completed', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '待完成案例',
        interviewNotes: '測試內容',
        industry: '財務',
        role: '會計',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, {
      method: 'POST',
    })
    expect(compareResponse.status).toBe(409)

    const payload = (await compareResponse.json()) as { error: { code: string; message: string } }
    expect(payload.error.code).toBe('MANUAL_COMPLETION_REQUIRED')
  })

  it('stores structured LLM analysis for completed case', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: '建議分數：91。摘要：主要問題在於回簽流程缺乏明確驗收。',
          suggestions: ['減少重複檢核'],
        }),
        { status: 200 },
      ),
    ) as typeof fetch

    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '完整案例',
        interviewNotes: '測試內容',
        industry: '財務',
        role: '會計',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        status: 'complete',
      }),
    })

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, {
      method: 'POST',
    })
    expect(compareResponse.status).toBe(200)

    const payload = (await compareResponse.json()) as {
      llmCompare: {
        officialScore: number
        llmSuggestedScore?: number
        scoreDiff?: number
        analysis: string
        status: string
      }
    }

    expect(payload.llmCompare.status).toBe('ready')
    expect(payload.llmCompare.officialScore).toBeGreaterThan(0)
    expect(payload.llmCompare.llmSuggestedScore).toBe(91)
    expect(payload.llmCompare.scoreDiff).toBe(91 - payload.llmCompare.officialScore)
    expect(payload.llmCompare.analysis).toContain('建議分數')
  })

  it('stores analysis even when llm suggested score is missing', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: '流程簡報清楚，節點設計可加快，總體可改善。',
          suggestions: ['補齊缺漏檢核'],
        }),
        { status: 200 },
      ),
    ) as typeof fetch

    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '無建議分數案例',
        interviewNotes: '測試內容',
        industry: '行政',
        role: '承辦人',
        frequency: 'monthly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        status: 'complete',
      }),
    })

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, {
      method: 'POST',
    })
    expect(compareResponse.status).toBe(200)

    const payload = (await compareResponse.json()) as {
      llmCompare: {
        officialScore: number
        llmSuggestedScore?: number
        scoreDiff?: number
        analysis: string
        status: string
      }
    }

    expect(payload.llmCompare.status).toBe('ready')
    expect(payload.llmCompare.officialScore).toBeGreaterThan(0)
    expect(payload.llmCompare.llmSuggestedScore).toBeUndefined()
    expect(payload.llmCompare.scoreDiff).toBeUndefined()
    expect(payload.llmCompare.analysis).toContain('流程簡報清楚')
  })

  it('stores structured analysis without raw provider payload', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    const providerResponsePayload = {
      message: '建議分數：75。重複步驟可再精簡。',
      suggestions: ['減少重複'],
      rawPayload: 'internal-only',
    }
    global.fetch = vi.fn(async () => new Response(JSON.stringify(providerResponsePayload), { status: 200 })) as typeof fetch

    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '原始回應排除案例',
        interviewNotes: '測試內容',
        industry: '行政',
        role: '承辦人',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, { method: 'POST' })
    expect(compareResponse.status).toBe(200)

    const { db } = await getCaseConnection()
  const persisted = await db
    .select()
    .from(llmComparisons)
    .where(and(eq(llmComparisons.caseId, created.id), eq(llmComparisons.provider, 'ollama')))

  expect(persisted).toHaveLength(1)
  expect(persisted[0]?.analysis).toBeTruthy()
  expect(persisted[0]?.analysis).toContain('重複步驟可再精簡')
  expect(persisted[0]?.analysis).toBeTypeOf('string')

  const parsed = JSON.parse(persisted[0]!.analysis as string)
    expect(parsed).not.toHaveProperty('message')
    expect(parsed).not.toHaveProperty('rawPayload')
    expect(parsed).toHaveProperty('summary')
    expect(parsed).toHaveProperty('keyInsights')
  })

  it('returns provider error with readable reason when LLM request fails', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    global.fetch = vi.fn(async () => {
      throw new Error('mocked timeout')
    }) as typeof fetch

    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '失敗回應案例',
        interviewNotes: '測試內容',
        industry: '行政',
        role: '承辦人',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, { method: 'POST' })
    expect(compareResponse.status).toBe(502)

    const payload = (await compareResponse.json()) as {
      error: {
        code: string
        message: string
        details: { reason: string }
      }
    }

    expect(payload.error.code).toBe('LLM_PROVIDER_ERROR')
    expect(payload.error.message).toBe('LLM Compare 執行失敗。')
    expect(payload.error.details.reason).toContain('mocked timeout')
  })
})

describe('markdown export endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-markdown-export-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('exports complete training case with structured sections and score', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '發票對帳',
        interviewNotes: '收單與報帳資料要能跨部門一致流轉。',
        industry: '財務',
        role: '會計',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const graphPayload = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '收單',
            systems: ['ERP'],
            estimatedMinutes: 13,
            hasWindowSwitching: false,
            hasDataTransfer: true,
            requiresJudgment: true,
          },
          {
            id: 'review',
            type: 'task',
            title: '審核',
            systems: ['ERP'],
            estimatedMinutes: 13,
            hasWindowSwitching: false,
            hasDataTransfer: true,
            requiresJudgment: true,
          },
          {
            id: 'entry',
            type: 'task',
            title: '結帳',
            systems: ['CRM'],
            estimatedMinutes: 13,
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [
          { id: 'e1', from: 'start', to: 'review' },
          { id: 'e2', from: 'review', to: 'entry' },
          { id: 'e3', from: 'entry', to: 'review' },
        ],
        layout: {
          start: { x: 0, y: 0 },
          review: { x: 140, y: 0 },
          entry: { x: 280, y: 0 },
        },
      },
    }

    const saveResponse = await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(graphPayload),
    })
    expect(saveResponse.status).toBe(200)

    const completeResponse = await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })
    expect(completeResponse.status).toBe(200)

    const exportResponse = await app.request(`/api/cases/${created.id}/export/markdown`)
    expect(exportResponse.status).toBe(200)
    expect(exportResponse.headers.get('content-type')).toContain('text/markdown')

    const payload = await exportResponse.text()
    expect(payload).toContain('# 發票對帳')
    expect(payload).toContain('## 案例資料')
    expect(payload).toContain('## 訪談快記')
    expect(payload).toContain('## Mermaid 流程圖')
    expect(payload).toContain('## Workflow Friction Score')
    expect(payload).toContain('分數：78')
    expect(payload).toContain('## AI 分析')
    expect(payload).toContain('## 商業分析')
    expect(payload).toContain('## 修訂建議')
  })

  it('exports interview draft with draft warning and missing list', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: '心理諮商所初診預約',
        interviewNotes: '第一次接待流程還不完整。',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const exportResponse = await app.request(`/api/cases/${created.id}/export/markdown`)
    expect(exportResponse.status).toBe(200)
    const payload = await exportResponse.text()

    expect(payload).toContain('狀態：訪談草稿')
    expect(payload).toContain('缺漏清單：')
    expect(payload).toContain('WorkflowGraph')
  })

  it('exports Mermaid flowchart block for graph payload', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '導入流程',
        interviewNotes: '要能輸出 mermaid。',
        industry: '行政',
        role: '專案管理',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const graphPayload = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '開始',
            systems: ['ERP'],
            estimatedMinutes: 5,
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
          {
            id: 'check',
            type: 'decision',
            title: '要不要核對？',
            systems: ['ERP'],
            estimatedMinutes: 6,
            hasWindowSwitching: false,
            hasDataTransfer: true,
            requiresJudgment: true,
          },
          {
            id: 'end',
            type: 'end',
            title: '完成',
            systems: ['ERP'],
            estimatedMinutes: 2,
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [
          { id: 'e1', from: 'start', to: 'check' },
          { id: 'e2', from: 'check', to: 'end', label: '是' },
          { id: 'e3', from: 'check', to: 'start', label: '否' },
        ],
        layout: {
          start: { x: 0, y: 0 },
          check: { x: 120, y: 0 },
          end: { x: 240, y: 0 },
        },
      },
    }

    const saveResponse = await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(graphPayload),
    })
    expect(saveResponse.status).toBe(200)

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const exportResponse = await app.request(`/api/cases/${created.id}/export/markdown`)
    expect(exportResponse.status).toBe(200)
    const payload = await exportResponse.text()

    expect(payload).toContain('## Mermaid 流程圖')
    expect(payload).toContain('```mermaid')
    expect(payload).toContain('flowchart TD')
  })

  it('can exclude LLM Compare section when includeLlmCompare=false', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '匯出排除 AI',
        interviewNotes: '測試不含 AI section。',
        industry: '行政',
        role: '承辦人',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              estimatedMinutes: 4,
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              estimatedMinutes: 2,
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const exportResponse = await app.request(`/api/cases/${created.id}/export/markdown?includeLlmCompare=false`)
    expect(exportResponse.status).toBe(200)
    const payload = await exportResponse.text()

    expect(payload).toContain('## AI 分析')
    expect(payload).toContain('本次匯出未勾選 AI 分析。')
    expect(payload).not.toContain('LLM 建議分數')
    expect(payload).not.toContain('官方分數：')
  })

  it('exports revision suggestion status and optional note', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '含備註修訂建議',
        interviewNotes: '確認修訂建議會輸出。',
        industry: '行政',
        role: '承辦人',
        frequency: 'monthly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const suggestionResponse = await app.request(`/api/cases/${created.id}/revision-suggestions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        source: '內部稽核',
        content: '補上補件通知紀錄',
        status: 'accepted',
        note: '已通知法規單位協作補件。',
      }),
    })
    expect(suggestionResponse.status).toBe(201)

    const exportResponse = await app.request(`/api/cases/${created.id}/export/markdown`)
    expect(exportResponse.status).toBe(200)
    const payload = await exportResponse.text()

    expect(payload).toContain('## 修訂建議')
    expect(payload).toContain('### 內部稽核')
    expect(payload).toContain('狀態：accepted')
    expect(payload).toContain('內容：補上補件通知紀錄')
    expect(payload).toContain('備註：已通知法規單位協作補件。')
  })
})

describe('backups endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined
  let originalFetch: typeof fetch | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-backups-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
    originalFetch = global.fetch
    global.fetch = originalFetch as typeof fetch
  })

  afterEach(() => {
    resetCaseConnectionCache()
    global.fetch = originalFetch as typeof fetch
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('creates a manual backup package and skips secrets file', async () => {
    const configureProvider = await app.request('/api/settings/llm-provider', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5',
      }),
    })
    expect(configureProvider.status).toBe(200)

    global.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: '建議分數：87。摘要：流程節點清楚，建議補強驗收紀錄。',
          suggestions: ['加上補件追蹤'],
        }),
        { status: 200 },
      ),
    ) as typeof fetch

    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '待備份案例',
        interviewNotes: '流程目前較順。',
        industry: '行政',
        role: '承辦人',
        frequency: 'weekly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    await app.request(`/api/cases/${created.id}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
            {
              id: 'end',
              type: 'end',
              title: '完成',
              systems: ['ERP'],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [{ id: 'e1', from: 'start', to: 'end' }],
          layout: {
            start: { x: 0, y: 0 },
            end: { x: 160, y: 0 },
          },
        },
      }),
    })

    await app.request(`/api/cases/${created.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ status: 'complete' }),
    })

    const compareResponse = await app.request(`/api/cases/${created.id}/llm-compare`, {
      method: 'POST',
    })
    expect(compareResponse.status).toBe(200)

    const suggestionResponse = await app.request(`/api/cases/${created.id}/revision-suggestions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        source: 'llm',
        content: '建議補強驗收紀錄欄位',
      }),
    })
    expect(suggestionResponse.status).toBe(201)

    const deletedCaseResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: '已刪除案例',
        interviewNotes: '會被軟刪除',
      }),
    })
    const deletedCase = (await deletedCaseResponse.json()) as { id: string }
    const deleteResponse = await app.request(`/api/cases/${deletedCase.id}`, { method: 'DELETE' })
    expect(deleteResponse.status).toBe(204)

    writeFileSync(join(tempRoot, 'data', 'secrets.enc.json'), JSON.stringify({ test: 'should-not-backup' }), 'utf8')

    const backupResponse = await app.request('/api/backups/run', { method: 'POST' })
    expect(backupResponse.status).toBe(200)
    const backupPayload = (await backupResponse.json()) as {
      backup: {
        mode: string
        backupId: string
        path: string
        caseCount: number
      }
    }
    expect(backupPayload.backup.mode).toBe('manual')
    expect(backupPayload.backup.caseCount).toBe(1)
    expect(backupPayload.backup.path).toContain('/backups/manual/')

    const backupDir = backupPayload.backup.path
    const casesPayload = JSON.parse(
      readFileSync(join(backupDir, 'cases.json'), 'utf8'),
    ) as {
      generatedAt: string
      includeDeleted: boolean
      items: Array<{ id: string; title: string }>
    }
    expect(casesPayload.includeDeleted).toBe(false)
    expect(casesPayload.items).toHaveLength(1)
    expect(casesPayload.items[0]!.id).toBe(created.id)
    expect(casesPayload.items[0]!.title).toBe('待備份案例')

    const casesMarkdown = readFileSync(join(backupDir, 'cases.md'), 'utf8')
    expect(casesMarkdown).toContain('# 待備份案例')
    expect(casesMarkdown).toContain('## AI 分析')
    expect(casesMarkdown).toContain('建議分數：87。摘要：流程節點清楚，建議補強驗收紀錄。')
    expect(casesMarkdown).toContain('## 修訂建議')
    expect(casesMarkdown).toContain('建議補強驗收紀錄欄位')

    expect(existsSync(join(backupDir, 'settings.json'))).toBe(true)
    expect(existsSync(join(backupDir, 'manifest.json'))).toBe(true)
    expect(existsSync(join(backupDir, 'workflow-radar.db'))).toBe(true)
    expect(existsSync(join(backupDir, 'secrets.enc.json'))).toBe(false)

    const manifestPayload = JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8')) as {
      mode: string
      backupId: string
      caseCount: number
    }
    expect(manifestPayload.mode).toBe('manual')
    expect(manifestPayload.backupId).toBe(backupPayload.backup.backupId)
    expect(manifestPayload.caseCount).toBe(1)

    const settingsPayload = JSON.parse(readFileSync(join(backupDir, 'settings.json'), 'utf8'))
    expect(Array.isArray(settingsPayload)).toBe(true)
    expect(settingsPayload.length).toBeGreaterThan(0)
  })

  it('supports scheduled backup and includeDeleted=true', async () => {
    const aliveCaseResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '備份案件 A',
        interviewNotes: '待打包',
      }),
    })
    const aliveCase = (await aliveCaseResponse.json()) as { id: string }

    const removedCaseResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '備份案件 B',
        interviewNotes: '待刪除',
      }),
    })
    const removedCase = (await removedCaseResponse.json()) as { id: string }
    const deleteRemovedResponse = await app.request(`/api/cases/${removedCase.id}`, { method: 'DELETE' })
    expect(deleteRemovedResponse.status).toBe(204)

    const backupResponse = await app.request('/api/backups/run?mode=scheduled&includeDeleted=true', { method: 'POST' })
    expect(backupResponse.status).toBe(200)

    const backupPayload = (await backupResponse.json()) as {
      backup: {
        mode: string
        path: string
        caseCount: number
      }
    }
    expect(backupPayload.backup.mode).toBe('scheduled')
    expect(backupPayload.backup.caseCount).toBe(2)

    const casesPayload = JSON.parse(readFileSync(join(backupPayload.backup.path, 'cases.json'), 'utf8')) as {
      includeDeleted: boolean
      items: Array<{ id: string; title: string }>
    }
    expect(casesPayload.includeDeleted).toBe(true)
    expect(casesPayload.items.map((item) => item.id)).toEqual(expect.arrayContaining([aliveCase.id, removedCase.id]))

    const markdown = readFileSync(join(backupPayload.backup.path, 'cases.md'), 'utf8')
    expect(markdown).toContain('備份案件 A')
    expect(markdown).toContain('備份案件 B')
  })

  it('generates deterministic backup folders with fake timer and separate scheduled/manual roots', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-06-15T10:20:30.123Z'))

      const firstBackup = await app.request('/api/backups/run?mode=manual', { method: 'POST' })
      expect(firstBackup.status).toBe(200)
      const firstPayload = (await firstBackup.json()) as {
        backup: { mode: string; path: string; backupId: string }
      }
      expect(firstPayload.backup.mode).toBe('manual')
      expect(firstPayload.backup.path).toContain('/backups/manual/2026-06-15T10_20_30_123Z')

      vi.setSystemTime(new Date('2026-06-15T10:20:31.456Z'))

      const scheduledBackup = await app.request('/api/backups/run?mode=scheduled', { method: 'POST' })
      expect(scheduledBackup.status).toBe(200)
      const scheduledPayload = (await scheduledBackup.json()) as {
        backup: { mode: string; path: string; backupId: string }
      }
      expect(scheduledPayload.backup.mode).toBe('scheduled')
      expect(scheduledPayload.backup.path).toContain('/backups/scheduled/2026-06-15T10_20_31_456Z')
      expect(scheduledPayload.backup.path).not.toBe(firstPayload.backup.path)

      const manualBackupRoot = readdirSync(join(tempRoot, 'backups', 'manual'))
      const scheduledBackupRoot = readdirSync(join(tempRoot, 'backups', 'scheduled'))
      expect(manualBackupRoot).toHaveLength(1)
      expect(scheduledBackupRoot).toHaveLength(1)
      expect(manualBackupRoot[0]).toBe('2026-06-15T10_20_30_123Z')
      expect(scheduledBackupRoot[0]).toBe('2026-06-15T10_20_31_456Z')
    } finally {
      vi.useRealTimers()
    }
  })

  it('retains latest 7 backups per mode and removes older ones', async () => {
    vi.useFakeTimers()
    const backupIdAt = (date: Date) => date.toISOString().replace(/[:.]/g, '_')

    try {
      const manualTimestamps: string[] = []
      const scheduledTimestamps: string[] = []
      const manualStart = new Date('2026-06-15T00:00:00.000Z')
      const scheduledStart = new Date('2026-06-15T01:00:00.000Z')

      for (let index = 0; index < 8; index += 1) {
        const manualTime = new Date(manualStart.getTime() + index * 60_000)
        const scheduledTime = new Date(scheduledStart.getTime() + index * 60_000)
        manualTimestamps.push(backupIdAt(manualTime))
        scheduledTimestamps.push(backupIdAt(scheduledTime))

        vi.setSystemTime(manualTime)
        const manualResponse = await app.request('/api/backups/run?mode=manual', { method: 'POST' })
        expect(manualResponse.status).toBe(200)

        vi.setSystemTime(scheduledTime)
        const scheduledResponse = await app.request('/api/backups/run?mode=scheduled', { method: 'POST' })
        expect(scheduledResponse.status).toBe(200)
      }

      const manualFolders = readdirSync(join(tempRoot, 'backups', 'manual')).sort()
      const scheduledFolders = readdirSync(join(tempRoot, 'backups', 'scheduled')).sort()

      expect(manualFolders).toHaveLength(7)
      expect(scheduledFolders).toHaveLength(7)

      expect(manualFolders).not.toContain(manualTimestamps[0]!)
      expect(manualFolders).toContain(manualTimestamps[manualTimestamps.length - 1]!)
      expect(scheduledFolders).not.toContain(scheduledTimestamps[0]!)
      expect(scheduledFolders).toContain(scheduledTimestamps[scheduledTimestamps.length - 1]!)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('revision suggestions endpoint', () => {
  let tempRoot: string
  let originalRoot: string | undefined

  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-revision-suggestion-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
  })

  it('creates, lists, and updates revision suggestion status', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'training',
        title: '修訂建議案例',
        interviewNotes: '測試建議',
        industry: '行政',
        role: '承辦人',
        frequency: 'monthly',
      }),
    })
    const created = (await createResponse.json()) as { id: string }

    const createSuggestionResponse = await app.request(`/api/cases/${created.id}/revision-suggestions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        source: 'llm',
        content: '建議明確化驗收標準',
      }),
    })
    expect(createSuggestionResponse.status).toBe(201)

    const createPayload = (await createSuggestionResponse.json()) as {
      suggestion: {
        id: string
        status: string
        source: string
        content: string
      }
    }

    expect(createPayload.suggestion.status).toBe('pending')
    expect(createPayload.suggestion.source).toBe('llm')
    expect(createPayload.suggestion.content).toBe('建議明確化驗收標準')

    const listResponse = await app.request(`/api/cases/${created.id}/revision-suggestions`)
    expect(listResponse.status).toBe(200)

    const listPayload = (await listResponse.json()) as {
      items: Array<{ id: string; status: string; source: string; content: string }>
      caseId: string
    }

    expect(listPayload.caseId).toBe(created.id)
    expect(listPayload.items).toHaveLength(1)
    expect(listPayload.items[0]?.status).toBe('pending')

    const updatePayload = {
      status: 'accepted' as const,
      note: '已採納：已加註驗收門檻。',
    }

    const updateResponse = await app.request(
      `/api/cases/${created.id}/revision-suggestions/${createPayload.suggestion.id}`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify(updatePayload),
      },
    )
    expect(updateResponse.status).toBe(200)

    const updated = (await updateResponse.json()) as {
      suggestion: {
        status: string
        note: string
        content: string
      }
    }

    expect(updated.suggestion.status).toBe('accepted')
    expect(updated.suggestion.note).toBe('已採納：已加註驗收門檻。')
    expect(updated.suggestion.content).toBe('建議明確化驗收標準')
  })
})
