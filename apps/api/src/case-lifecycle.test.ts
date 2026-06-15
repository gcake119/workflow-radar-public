import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { app } from './app'
import { getCaseConnection, resetCaseConnectionCache } from './db/case-lifecycle'
import { workflowGraphs } from './db/schema'

let tempRoot: string

function toJsonBody(response: Response) {
  return response.json()
}

describe('case lifecycle API', () => {
  beforeEach(() => {
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-cases-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
  })

  afterEach(() => {
    resetCaseConnectionCache()
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('creates an interview draft case', async () => {
    const response = await app.request('/api/cases', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        mode: 'interview',
        title: 'Customer call follow-up',
        interviewNotes: 'User often forgets follow-up steps.',
      }),
    })

    expect(response.status).toBe(201)
    const body = await toJsonBody(response)

    expect(body.mode).toBe('interview')
    expect(body.status).toBe('draft')
    expect(body.source).toBe('custom')
    expect(body.title).toBe('Customer call follow-up')
    expect(body.interviewNotes).toBe('User often forgets follow-up steps.')
    expect(body.tags).toEqual([])
  })

  it('soft deletes a case and can restore it', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'training',
        title: 'Demo case',
        interviewNotes: 'Initial draft content.',
      }),
    })
    const created = (await toJsonBody(createResponse)) as { id: string }

    const deleteResponse = await app.request(`/api/cases/${created.id}`, { method: 'DELETE' })
    expect(deleteResponse.status).toBe(204)

    const listResponse = await app.request('/api/cases')
    const listBody = (await toJsonBody(listResponse)) as { items: Array<{ id: string }> }
    expect(listBody.items.find((item) => item.id === created.id)).toBeUndefined()

    const restoreResponse = await app.request(`/api/cases/${created.id}/restore`, { method: 'POST' })
    expect(restoreResponse.status).toBe(200)
    const restored = await toJsonBody(restoreResponse)
    expect(restored.status).toBe('draft')

    const listAfterRestore = await app.request('/api/cases')
    const listAfterRestoreBody = (await toJsonBody(listAfterRestore)) as { items: Array<{ id: string }> }
    expect(listAfterRestoreBody.items.find((item) => item.id === created.id)).toBeDefined()
  })

  it('permanently deletes a trashed case', async () => {
    const createResponse = await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'interview',
        title: 'To be removed',
        interviewNotes: 'Should be gone after permanent delete.',
      }),
    })
    const created = (await toJsonBody(createResponse)) as { id: string }

    await app.request(`/api/cases/${created.id}`, { method: 'DELETE' })
    const permanentDeleteResponse = await app.request(`/api/cases/${created.id}?permanent=true`, {
      method: 'DELETE',
    })
    expect(permanentDeleteResponse.status).toBe(204)

    const restoredResponse = await app.request(`/api/cases/${created.id}/restore`, { method: 'POST' })
    expect(restoredResponse.status).toBe(404)
  })

  it('lists built-in demo prompts with 10 items', async () => {
    const response = await app.request('/api/demo-prompts')
    expect(response.status).toBe(200)

    const body = (await response.json()) as { items: Array<{ id: string; title: string; interviewNotes: string }> }
    expect(body.items).toHaveLength(10)
    expect(body.items[0]?.id).toBe('demo-01')
    expect(body.items[0]?.title).toBe('跨部門請假核准流程')
  })

  it('starts editable training case from demo prompt without mutating built-in prompt', async () => {
    const listBeforeResponse = await app.request('/api/demo-prompts')
    const listBefore = (await listBeforeResponse.json()) as {
      items: Array<{ id: string; title: string; interviewNotes: string }>
    }

    const fromDemoResponse = await app.request('/api/cases/from-demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ demoId: 'demo-01' }),
    })
    expect(fromDemoResponse.status).toBe(201)

    const createdCase = (await fromDemoResponse.json()) as {
      id: string
      mode: string
      source: string
      title: string
      interviewNotes: string
      status: string
    }
    expect(createdCase.mode).toBe('training')
    expect(createdCase.source).toBe('demo')
    expect(createdCase.status).toBe('draft')
    expect(createdCase.title).toBe('跨部門請假核准流程')
    expect(createdCase.interviewNotes).toBe(listBefore.items[0]?.interviewNotes)

    const listAfterResponse = await app.request('/api/demo-prompts')
    const listAfter = (await listAfterResponse.json()) as {
      items: Array<{ id: string; title: string; interviewNotes: string }>
    }
    expect(listAfter).toEqual(listBefore)
  })

  it('rejects unknown demoId', async () => {
    const response = await app.request('/api/cases/from-demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ demoId: 'not-found' }),
    })
    expect(response.status).toBe(400)
  })

  it('searches full content across title and interview fields', async () => {
    await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'interview',
        title: '年度報表盤點',
        interviewNotes: '使用者在最後想匯出報表。',
        role: '業務分析師',
        industry: '財務',
      }),
    })

    await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'interview',
        title: '客服回覆流程',
        interviewNotes: '有客訴問題時，會先記錄。',
        role: '客服',
        industry: '顧客服務',
      }),
    })

    const byTitle = await app.request('/api/cases?q=年度')
    expect(byTitle.status).toBe(200)
    const byTitleBody = (await byTitle.json()) as { items: Array<{ id: string; title: string }> }
    expect(byTitleBody.items.some((item) => item.title === '年度報表盤點')).toBe(true)

    const byIndustry = await app.request('/api/cases?q=顧客服務')
    expect(byIndustry.status).toBe(200)
    const byIndustryBody = (await byIndustry.json()) as { items: Array<{ id: string; title: string }> }
    expect(byIndustryBody.items.some((item) => item.title === '客服回覆流程')).toBe(true)

    const byNotes = await app.request('/api/cases?q=匯出報表')
    expect(byNotes.status).toBe(200)
    const byNotesBody = (await byNotes.json()) as { items: Array<{ id: string; title: string }> }
    expect(byNotesBody.items.some((item) => item.title === '年度報表盤點')).toBe(true)
  })

  it('searches workflow node systems and pain points and excludes trashed cases by default', async () => {
    const response = await app.request('/api/cases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        mode: 'training',
        title: '供應鏈流程訓練',
        interviewNotes: '從下單到入庫。',
      }),
    })

    const created = (await response.json()) as { id: string }
    const { db } = await getCaseConnection(tempRoot)
    const now = new Date().toISOString()

    await db.insert(workflowGraphs).values({
      id: randomUUID(),
      caseId: created.id,
      nodes: JSON.stringify([
        {
          id: 's1',
          type: 'start',
          title: '接收採購單',
          systems: ['ERP', '倉儲'],
          hasWindowSwitching: false,
          hasDataTransfer: true,
          requiresJudgment: false,
          painFlags: {
            duplicate: true,
            rework: false,
            missingInput: false,
          },
        },
      ]),
      edges: JSON.stringify([]),
      layout: JSON.stringify({ s1: { x: 0, y: 0 } }),
      createdAt: now,
      updatedAt: now,
    })

    const bySystem = await app.request('/api/cases?q=ERP')
    expect(bySystem.status).toBe(200)
    const bySystemBody = (await bySystem.json()) as { items: Array<{ id: string; title: string }> }
    expect(bySystemBody.items.find((item) => item.title === '供應鏈流程訓練')).toBeDefined()

    const byPain = await app.request('/api/cases?q=missingInput')
    expect(byPain.status).toBe(200)
    const byPainBody = (await byPain.json()) as { items: Array<{ id: string; title: string }> }
    expect(byPainBody.items.find((item) => item.title === '供應鏈流程訓練')).toBeDefined()

    await app.request(`/api/cases/${created.id}`, { method: 'DELETE' })
    const searchDeleted = await app.request('/api/cases?q=供應鏈')
    expect(searchDeleted.status).toBe(200)
    const searchDeletedBody = (await searchDeleted.json()) as { items: Array<{ id: string; title: string }> }
    expect(searchDeletedBody.items.find((item) => item.id === created.id)).toBeUndefined()
  })
})
