export type PortProbe = (port: number) => Promise<boolean>

export async function probePortAvailability(port: number): Promise<boolean> {
  const { createServer } = await import('node:net')

  return new Promise<boolean>((resolve) => {
    const server = createServer()
    server.unref()
    server.once('error', () => resolve(false))
    server.once('listening', () => {
      server.close()
      resolve(true)
    })
    server.listen(port, '127.0.0.1')
  })
}

export async function findAvailablePort(startPort: number, maxOffset = 20, probe: PortProbe = probePortAvailability): Promise<number> {
  for (let offset = 0; offset <= maxOffset; offset += 1) {
    const candidate = startPort + offset
    const ok = await probe(candidate)

    if (ok) {
      return candidate
    }
  }

  throw new Error(`No available port after ${startPort} with offset ${maxOffset}`)
}
