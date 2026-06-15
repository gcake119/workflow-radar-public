import { serve } from '@hono/node-server'
import { app, type BackupMode, runBackup } from './app'
import { ensureDataRoot } from './data-root'
import { applyMigrations } from './db/migrate'
import { purgeExpiredDeletedCases } from './db/case-lifecycle'

export interface StartServerOptions {
  port: number
  dataRoot?: string
}

interface StartTrashRetentionOptions {
  dataRoot?: string
  retentionDays?: number
  intervalMs?: number
}

interface TrashRetentionHandle {
  stop: () => void
}

const DAY_IN_MS = 24 * 60 * 60 * 1000
const DEFAULT_BACKUP_HOUR = 3
const DEFAULT_BACKUP_MINUTE = 0

export interface StartBackupSchedulerOptions {
  dataRoot?: string
  scheduleHour?: number
  scheduleMinute?: number
  intervalMs?: number
  initialDelayMs?: number
}

interface BackupSchedulerHandle {
  stop: () => void
}

function parseNumberOrDefault(value: string | undefined, fallback: number) {
  if (value === undefined) {
    return fallback
  }

  const parsed = Number.parseInt(value, 10)
  if (Number.isNaN(parsed)) {
    return fallback
  }

  return parsed
}

function msUntilNextMinute(now: Date, hour: number, minute: number) {
  const next = new Date(now)
  next.setHours(hour, minute, 0, 0)
  if (next <= now) {
    next.setDate(next.getDate() + 1)
  }

  return Math.max(0, next.getTime() - now.getTime())
}

export async function startBackupScheduler({
  dataRoot,
  scheduleHour = DEFAULT_BACKUP_HOUR,
  scheduleMinute = DEFAULT_BACKUP_MINUTE,
  intervalMs = DAY_IN_MS,
  initialDelayMs,
}: StartBackupSchedulerOptions = {}): Promise<BackupSchedulerHandle> {
  const root = dataRoot ?? process.cwd()
  const now = new Date()
  const safeHour = Number.isInteger(scheduleHour) ? scheduleHour : DEFAULT_BACKUP_HOUR
  const safeMinute = Number.isInteger(scheduleMinute) ? scheduleMinute : DEFAULT_BACKUP_MINUTE
  const delay = initialDelayMs ?? msUntilNextMinute(now, safeHour, safeMinute)
  const runScheduledBackup = () => {
    void runBackup({
      mode: 'scheduled' as BackupMode,
      root,
      now: new Date(),
    }).catch(() => {
      // 避免排程發生錯誤中斷後續排程
    })
  }

  let interval: ReturnType<typeof setInterval> | null = null
  const timeout = setTimeout(() => {
    runScheduledBackup()
    interval = setInterval(runScheduledBackup, intervalMs)
  }, delay)

  return {
    stop: () => {
      clearTimeout(timeout)
      if (interval) {
        clearInterval(interval)
      }
    },
  }
}

export async function startTrashRetentionCleanup({
  dataRoot,
  retentionDays = 30,
  intervalMs = DAY_IN_MS,
}: StartTrashRetentionOptions = {}): Promise<TrashRetentionHandle> {
  await purgeExpiredDeletedCases(retentionDays, dataRoot)

  const timer = setInterval(() => {
    void purgeExpiredDeletedCases(retentionDays, dataRoot)
  }, intervalMs)

  return {
    stop: () => clearInterval(timer),
  }
}

export async function startServer({ port, dataRoot }: StartServerOptions) {
  const paths = ensureDataRoot(dataRoot)

  await applyMigrations(paths.databasePath)
  const trashRetentionCleanup = await startTrashRetentionCleanup({ dataRoot: paths.root })
  const backupScheduler = await startBackupScheduler({
    dataRoot: paths.root,
    scheduleHour: parseNumberOrDefault(process.env.WORKFLOW_RADAR_BACKUP_HOUR, DEFAULT_BACKUP_HOUR),
    scheduleMinute: parseNumberOrDefault(process.env.WORKFLOW_RADAR_BACKUP_MINUTE, DEFAULT_BACKUP_MINUTE),
  })

  const server = serve({
    fetch: app.fetch,
    port,
  })

  return {
    server,
    dataRoot: paths,
    trashRetentionCleanup,
    backupScheduler,
  }
}
