import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as appModule from './app'
import { startBackupScheduler } from './server'

describe('backup scheduler', () => {
  let realSetTimeout: typeof setTimeout
  let realSetInterval: typeof setInterval

  beforeEach(() => {
    realSetTimeout = global.setTimeout
    realSetInterval = global.setInterval
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs scheduled backup job at startup delay and repeats by interval', async () => {
    const backupMock = vi
      .spyOn(appModule, 'runBackup')
      .mockResolvedValue({
        backup: {
          mode: 'scheduled',
          backupId: '2026-06-15T10_00_00_000Z',
          path: '/tmp/root/backups/scheduled/2026-06-15T10_00_00_000Z',
          caseCount: 0,
        },
      })

    const scheduler = await startBackupScheduler({
      dataRoot: '/tmp/root',
      initialDelayMs: 1000,
      intervalMs: 5000,
      scheduleHour: 3,
      scheduleMinute: 0,
    })

    vi.advanceTimersByTime(999)
    expect(backupMock).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    await Promise.resolve()

    vi.advanceTimersByTime(5000)
    await Promise.resolve()

    expect(backupMock).toHaveBeenCalledTimes(2)
    expect(backupMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mode: 'scheduled',
        root: '/tmp/root',
      }),
    )

    scheduler.stop()
    backupMock.mockRestore()

    expect(realSetTimeout).toBeDefined()
    expect(realSetInterval).toBeDefined()
  })
})
