import path from 'node:path'
import { mkdirSync } from 'node:fs'
import { existsSync } from 'node:fs'
import os from 'node:os'

export interface DataRootPaths {
  root: string
  dataDir: string
  databasePath: string
  settingsPath: string
  secretsPath: string
  backupsDir: string
}

const DEFAULT_ROOT = '.workflow-radar'
const DB_FILE = 'workflow-radar.db'
const SETTINGS_FILE = 'settings.json'
const SECRETS_FILE = 'secrets.enc.json'

function ensureDirectory(target: string): void {
  if (!existsSync(target)) {
    mkdirSync(target, { recursive: true })
  }
}

export function resolveDataRoot(input?: string): string {
  if (input) {
    return input
  }

  if (process.env.WORKFLOW_RADAR_DATA_ROOT) {
    return process.env.WORKFLOW_RADAR_DATA_ROOT
  }

  return path.join(os.homedir(), DEFAULT_ROOT)
}

export function ensureDataRoot(input?: string): DataRootPaths {
  const root = resolveDataRoot(input)
  const dataDir = path.join(root, 'data')
  const backupsDir = path.join(root, 'backups')

  ensureDirectory(root)
  ensureDirectory(dataDir)
  ensureDirectory(backupsDir)

  return {
    root,
    dataDir,
    backupsDir,
    databasePath: path.join(dataDir, DB_FILE),
    settingsPath: path.join(dataDir, SETTINGS_FILE),
    secretsPath: path.join(dataDir, SECRETS_FILE),
  }
}
