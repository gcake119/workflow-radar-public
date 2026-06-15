import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findAvailablePort } from './ports.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '../../..')
const tsxBin = path.join(projectRoot, 'node_modules/.bin/tsx')
const viteBin = path.join(projectRoot, 'node_modules/.bin/vite')
const apiDistEntry = path.join(projectRoot, 'apps/api/dist/index.js')
const apiSrcEntry = path.join(projectRoot, 'apps/api/src/index.ts')

function waitForExit(code: number): never {
  process.exit(code)
}

async function main() {
  const defaultApiPort = Number(process.env.WORKFLOW_RADAR_API_PORT || 8787)
  const defaultWebPort = Number(process.env.VITE_PORT || 5173)

  const apiPort = await findAvailablePort(defaultApiPort)
  const webPort = await findAvailablePort(defaultWebPort)

  if (apiPort !== defaultApiPort) {
    console.log(`Port ${defaultApiPort} 被占用，改用 ${apiPort}`)
  }

  if (webPort !== defaultWebPort) {
    console.log(`Port ${defaultWebPort} 被占用，改用 ${webPort}`)
  }

  const apiCommand = existsSync(apiDistEntry) ? process.execPath : tsxBin
  const apiArgs = existsSync(apiDistEntry) ? [apiDistEntry, `--port=${apiPort}`] : [apiSrcEntry, `--port=${apiPort}`]

  const api = spawn(apiCommand, apiArgs, {
    cwd: projectRoot,
    env: {
      ...process.env,
      WORKFLOW_RADAR_API_PORT: String(apiPort),
      WORKFLOW_RADAR_DATA_ROOT: process.env.WORKFLOW_RADAR_DATA_ROOT,
    },
    stdio: 'inherit',
  })

  const web = spawn(viteBin, ['--host', '127.0.0.1', '--port', String(webPort)], {
    cwd: path.join(projectRoot, 'apps/web'),
    env: {
      ...process.env,
      VITE_API_BASE_URL: `http://127.0.0.1:${apiPort}`,
    },
    stdio: 'inherit',
  })

  const onExit = () => {
    api.kill()
    web.kill()
    waitForExit(0)
  }

  process.on('SIGINT', onExit)
  process.on('SIGTERM', onExit)

  console.log(`Local app running: ${new Date().toLocaleString('zh-TW')}`)
  console.log(`Web:   http://127.0.0.1:${webPort}`)
  console.log(`API:   http://127.0.0.1:${apiPort}`)

  api.on('exit', (code) => {
    if (code !== 0) {
      console.error(`API process exited with code ${code}`)
      onExit()
    }
  })

  web.on('exit', (code) => {
    if (code !== 0) {
      console.error(`Web process exited with code ${code}`)
      onExit()
    }
  })
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
