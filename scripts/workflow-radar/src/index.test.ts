import { describe, expect, it } from 'vitest'
import { findAvailablePort } from './ports'

describe('port finder', () => {
  it('returns the preferred port when it is available', async () => {
    const port = await findAvailablePort(5173, 4, async (candidate) => candidate === 5173)

    expect(port).toBe(5173)
  })

  it('falls back to the next port when the preferred one is blocked', async () => {
    const blockedPorts = new Set<number>([8787])
    const port = await findAvailablePort(8787, 4, async (candidate) => !blockedPorts.has(candidate))

    expect(port).toBeGreaterThanOrEqual(8788)
  })
})
