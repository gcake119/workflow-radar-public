import { rmSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'

import { applyMigrations } from './migrate'

let tempDir: string

describe('database migrations', () => {
  beforeEach(() => {
    tempDir = mkdtempSync(join(os.tmpdir(), 'workflow-radar-migrate-'))
  })

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('creates all required workflow tables', async () => {
    const dbPath = join(tempDir, 'workflow-radar.db')
    const { sqlite } = await applyMigrations(dbPath)

    const rows = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cases','workflow_graphs','llm_comparisons','revision_suggestions','settings')`).all() as Array<{ name: string }>
    const tableNames = rows.map((row) => row.name).sort()

    expect(tableNames).toEqual([
      'cases',
      'llm_comparisons',
      'revision_suggestions',
      'settings',
      'workflow_graphs',
    ])

    sqlite.close()
  })

  it('adds foreign key constraints for detail tables', async () => {
    const dbPath = join(tempDir, 'workflow-radar.db')
    const { sqlite } = await applyMigrations(dbPath)
    const tableInfo = sqlite.prepare('PRAGMA foreign_key_list(revision_suggestions)').all() as Array<{
      table: string
      from: string
      to: string
    }>

    expect(tableInfo).toHaveLength(1)
    expect(tableInfo[0]).toMatchObject({ table: 'cases', from: 'case_id', to: 'id' })

    sqlite.close()
  })
})
