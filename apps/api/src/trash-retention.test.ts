import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCase, getCaseConnection, resetCaseConnectionCache } from './db/case-lifecycle'
import { cases } from './db/schema'
import { app } from './app'
import { startTrashRetentionCleanup } from './server'

const DAY_IN_MS = 24 * 60 * 60 * 1000

let tempRoot: string
let cleanupHandle: { stop: () => void }

async function createDeletedCase(title: string, deletedAt: Date): Promise<string> {
  const { id } = await createCase({
    mode: 'interview',
    title,
    interviewNotes: `${title} 內容`,
  }, tempRoot)

  const response = await app.request(`/api/cases/${id}`, { method: 'DELETE' })
  expect(response.status).toBe(204)

  const { db } = await getCaseConnection(tempRoot)
  await db
    .update(cases)
    .set({ status: 'deleted', deletedAt: deletedAt.toISOString() })
    .where(eq(cases.id, id))

  return id
}

async function listDeletedCaseIds(): Promise<string[]> {
  const response = await app.request('/api/cases?includeDeleted=true')
  const body = (await response.json()) as { items: Array<{ id: string }> }

  return body.items.map((item) => item.id)
}

describe('trash retention', () => {
  beforeEach(async () => {
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-trash-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = tempRoot
    resetCaseConnectionCache()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-15T00:00:00.000Z'))
  })

  afterEach(async () => {
    cleanupHandle?.stop()
    resetCaseConnectionCache()
    vi.useRealTimers()
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('purges deleted cases at startup and once per day', async () => {
    const expiredId = await createDeletedCase(
      '應刪除案例',
      new Date(Date.now() - 31 * DAY_IN_MS),
    )
    const freshId = await createDeletedCase('仍留存案例', new Date(Date.now() - 1 * DAY_IN_MS))
    const activeId = (await createCase({
      mode: 'interview',
      title: '使用中案例',
      interviewNotes: '不應該被刪除',
    }, tempRoot)).id

    cleanupHandle = await startTrashRetentionCleanup({
      dataRoot: tempRoot,
      retentionDays: 30,
      intervalMs: DAY_IN_MS,
    })

    await vi.advanceTimersByTimeAsync(0)

    const afterStartup = await listDeletedCaseIds()
    expect(afterStartup).toContain(freshId)
    expect(afterStartup).toContain(activeId)
    expect(afterStartup).not.toContain(expiredId)

    const secondExpiredId = await createDeletedCase(
      '下一輪待刪除',
      new Date(Date.now() - 31 * DAY_IN_MS),
    )

    await vi.advanceTimersByTimeAsync(23 * 60 * 60 * 1000)
    const after23h = await listDeletedCaseIds()
    expect(after23h).toContain(secondExpiredId)

    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
    const after25h = await listDeletedCaseIds()
    expect(after25h).not.toContain(secondExpiredId)
  })
})
