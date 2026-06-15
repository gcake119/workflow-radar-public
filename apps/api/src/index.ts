import { parseArgs } from 'node:util'
import { findAvailablePort } from './port'
import { startServer } from './server'

async function main() {
  const args = process.argv.slice(2)
  const { values } = parseArgs({
    args,
    options: {
      port: { type: 'string' },
    },
  })

  const preferredPort = Number(values.port ?? process.env.WORKFLOW_RADAR_API_PORT ?? 8787)
  const port = await findAvailablePort(preferredPort)

  const { dataRoot } = await startServer({
    port,
    dataRoot: process.env.WORKFLOW_RADAR_DATA_ROOT,
  })

  console.log(`API started on http://127.0.0.1:${port} (dataRoot: ${dataRoot.root})`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
