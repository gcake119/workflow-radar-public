import path from 'node:path'
import { defineConfig } from '@playwright/test'

const webPort = Number(process.env.WORKFLOW_RADAR_E2E_WEB_PORT ?? 18873)
const apiPort = Number(process.env.WORKFLOW_RADAR_E2E_API_PORT ?? 18887)
const dataRoot = path.join(process.cwd(), '.workflow-radar-e2e')

export default defineConfig({
  testDir: path.join(process.cwd(), 'e2e'),
  retries: 0,
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: 'on-first-retry',
  },
  webServer: {
    command: `WORKFLOW_RADAR_DATA_ROOT=${dataRoot} WORKFLOW_RADAR_API_PORT=${apiPort} VITE_PORT=${webPort} node ../../scripts/workflow-radar/dist/index.js`,
    url: `http://127.0.0.1:${webPort}`,
    reuseExistingServer: true,
    timeout: 120000,
  },
  expect: {
    timeout: 10000,
  },
})
