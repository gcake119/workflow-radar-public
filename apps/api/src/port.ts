export async function findAvailablePort(startPort: number, maxOffset = 20): Promise<number> {
  const net = await import('node:net')
  let port = startPort

  for (let offset = 0; offset <= maxOffset; offset += 1, port += 1) {
    const candidate = startPort + offset

    const result = await new Promise<boolean>((resolve) => {
      const server = net.createServer()
      server.unref()
      server.once('error', () => {
        resolve(false)
      })
      server.once('listening', () => {
        server.close()
        resolve(true)
      })
      server.listen(candidate)
    })

    if (result) {
      return candidate
    }
  }

  throw new Error(`No available port found after ${startPort}+${maxOffset}`)
}
