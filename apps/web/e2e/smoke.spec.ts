import { expect, test, type APIRequestContext } from '@playwright/test'

const API_BASE = `http://127.0.0.1:${process.env.WORKFLOW_RADAR_E2E_API_PORT ?? '18887'}`

async function waitForApiHealth(request: APIRequestContext) {
  await expect
    .poll(
      async () => {
        try {
          const response = await request.get(`${API_BASE}/api/health`)
          return response.ok()
        } catch {
          return false
        }
      },
      {
        message: 'API health endpoint should become ready',
        timeout: 20_000,
      },
    )
    .toBe(true)
}

async function createInterviewDraftCase(request: APIRequestContext) {
  const response = await request.post(`${API_BASE}/api/cases`, {
    headers: { 'content-type': 'application/json' },
    data: JSON.stringify({
      title: `訪談草稿-${Date.now()}`,
      interviewNotes: '本次訪談為草稿輸入。',
      mode: 'interview',
    }),
  })

  const body = await response.json()
  expect(response.ok()).toBeTruthy()
  expect(typeof body.id).toBe('string')
  return body.id as string
}

async function createTrainingCaseFromDemo(request: APIRequestContext) {
  const promptListResponse = await request.get(`${API_BASE}/api/demo-prompts`)
  expect(promptListResponse.ok()).toBeTruthy()
  const promptBody = await promptListResponse.json()
  const demoId = promptBody.items?.[0]?.id
  expect(typeof demoId).toBe('string')

  const response = await request.post(`${API_BASE}/api/cases/from-demo`, {
    headers: { 'content-type': 'application/json' },
    data: JSON.stringify({ demoId }),
  })
  const body = await response.json()
  expect(response.ok()).toBeTruthy()
  expect(typeof body.id).toBe('string')
  return body.id as string
}

async function patchTrainingCaseToComplete(
  request: APIRequestContext,
  caseId: string,
  workflowGraph: object,
) {
  const patchResponse = await request.patch(`${API_BASE}/api/cases/${encodeURIComponent(caseId)}`, {
    headers: { 'content-type': 'application/json' },
    data: JSON.stringify({
      status: 'complete',
      mode: 'training',
      industry: '客訴處理',
      role: '客服經理',
      frequency: 'daily',
    }),
  })
  expect(patchResponse.ok()).toBeTruthy()

  const graphResponse = await request.put(`${API_BASE}/api/cases/${encodeURIComponent(caseId)}/workflow-graph`, {
    headers: { 'content-type': 'application/json' },
    data: JSON.stringify({
      workflowGraph,
    }),
  })
  expect(graphResponse.ok()).toBeTruthy()
}

test('workflow radar smoke for core flows', async ({ page, request }) => {
  await waitForApiHealth(request)
  await page.goto('/')

  await page.getByRole('button', { name: '檢查 API 狀態' }).click()
  await expect(page.getByText('API 連線正常')).toBeVisible()

  const draftCaseId = await createInterviewDraftCase(request)
  await page.locator('#case-id').fill(draftCaseId)
  await page.getByRole('button', { name: '載入 Radar 分析' }).click()
  await expect(page.getByText('🔒')).toBeVisible()

  const trainingCaseId = await createTrainingCaseFromDemo(request)
  await page.locator('#case-id').fill(trainingCaseId)
  await page.getByRole('button', { name: '載入 Radar 分析' }).click()
  await expect(page.getByText('🔒')).toBeVisible()

  await page.locator('#outline-text').fill('開始：A\nA -> B')
  await page.getByRole('button', { name: '解析大綱' }).click()
  await expect(page.locator('[data-testid="parsed-graph-summary"]')).toHaveText(/2 節點/)
  await page.getByRole('button', { name: '確認覆蓋流程圖' }).click()

  await page.locator('#new-node-title').fill('複核')
  await page.locator('#new-node-type').selectOption('task')
  await page.getByRole('button', { name: '新增節點' }).click()

  await patchTrainingCaseToComplete(request, trainingCaseId, {
    nodes: [
      { id: 'start', type: 'start', title: '開始', systems: ['ERP'], hasWindowSwitching: false, hasDataTransfer: false, requiresJudgment: false },
      { id: 'n1', type: 'task', title: '複核', systems: [], hasWindowSwitching: false, hasDataTransfer: false, requiresJudgment: false },
    ],
    edges: [{ id: 'e1', from: 'start', to: 'n1', label: '完成' }],
    layout: { start: { x: 0, y: 0 }, n1: { x: 120, y: 0 } },
  })

  await page.getByRole('button', { name: '載入 Radar 分析' }).click()
  await expect(page.getByText(/Friction Score：/)).toBeVisible()

  const exportResponse = await request.get(
    `${API_BASE}/api/cases/${encodeURIComponent(trainingCaseId)}/export/markdown?includeLlmCompare=false`,
  )
  expect(exportResponse.ok()).toBeTruthy()
  const markdown = await exportResponse.text()
  expect(markdown).toContain('## Workflow Friction Score')

  await page.getByRole('button', { name: '載入設定' }).click()
  await expect(page.getByRole('button', { name: '立即備份' })).toBeVisible()
  await page.getByRole('button', { name: '立即備份' }).click()
  await expect(page.locator('text=已建立 manual 備份：')).toBeVisible()

  await page.getByRole('button', { name: '載入診斷資訊' }).click()
  await expect(page.getByText('系統診斷')).toBeVisible()
  await expect(page.getByText(/備份根目錄/)).toBeVisible()
})
