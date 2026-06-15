import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { ensureDataRoot, resolveDataRoot } from './data-root'

let tempRoot: string
let originalRoot: string | undefined

describe('local data root', () => {
  beforeEach(() => {
    originalRoot = process.env.WORKFLOW_RADAR_DATA_ROOT
    tempRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-root-'))
  })

  afterEach(() => {
    if (originalRoot === undefined) {
      delete process.env.WORKFLOW_RADAR_DATA_ROOT
    } else {
      process.env.WORKFLOW_RADAR_DATA_ROOT = originalRoot
    }
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('creates required folders and database path on first launch', () => {
    const paths = ensureDataRoot(tempRoot)

    expect(paths.root).toBe(tempRoot)
    expect(paths.dataDir).toBe(join(tempRoot, 'data'))
    expect(paths.backupsDir).toBe(join(tempRoot, 'backups'))
    expect(existsSync(paths.dataDir)).toBe(true)
    expect(existsSync(paths.backupsDir)).toBe(true)
    expect(paths.databasePath).toBe(join(paths.dataDir, 'workflow-radar.db'))
    expect(paths.settingsPath).toBe(join(paths.dataDir, 'settings.json'))
    expect(paths.secretsPath).toBe(join(paths.dataDir, 'secrets.enc.json'))
  })

  it('prioritizes WORKFLOW_RADAR_DATA_ROOT when resolving root', () => {
    const envRoot = mkdtempSync(join(os.tmpdir(), 'workflow-radar-env-root-'))
    process.env.WORKFLOW_RADAR_DATA_ROOT = envRoot

    expect(resolveDataRoot()).toBe(envRoot)
    expect(resolveDataRoot('/custom')).toBe('/custom')
    rmSync(envRoot, { recursive: true, force: true })
  })
})
