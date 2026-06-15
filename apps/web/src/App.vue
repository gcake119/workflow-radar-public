<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import SystemSuggestionPanel from './components/SystemSuggestionPanel.vue'
import WorkflowGraphEditor from './components/WorkflowGraphEditor.vue'
import RevisionSuggestionPanel from './components/RevisionSuggestionPanel.vue'

const apiUrl = computed(() => import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787')
const status = ref('未啟動')
const caseId = ref('')
const radarLoading = ref(false)
const radarError = ref('')
const llmCompareLoading = ref(false)
const llmCompareError = ref('')
const radarAnalysis = ref<
  | {
      scoreLocked: boolean
      scoreAvailable: boolean
      score?: number
      missingRequirements?: string[]
      scoreExplanation?: {
        summary?: string
        formula: string
        componentBreakdown: Record<string, number>
      }
      timings?: {
        totalMinutes: number
        longestPathMinutes: number
      }
    }
  | null
>(null)
const llmCompareResult = ref<
  | {
      status: string
      officialScore: number | undefined
      llmSuggestedScore: number | undefined
      scoreDiff: number | undefined
      analysis: string
      provider: string
    }
  | null
>(null)
const diagnosticsLoading = ref(false)
const diagnosticsError = ref('')
const diagnosticsData = ref<{
  sqlite: {
    root: string
    databasePath: string
    exists: boolean
  }
  backups: {
    root: string
    manual: {
      latest: string | null
      count: number
      path?: string
    }
    scheduled: {
      latest: string | null
      count: number
      path?: string
    }
  }
  llm: {
    provider: {
      provider: string
      baseUrl: string
      model: string
      createdAt?: string
      updatedAt?: string
    } | null
    configured: boolean
  }
} | null>(null)
const commonSystems = ref<string[]>([])
const commonSystemsLoading = ref(false)
const commonSystemsError = ref('')
const commonSystemDraft = ref('')
const llmProviderLoading = ref(false)
const llmProviderError = ref('')
const llmProviderSaving = ref(false)
const llmProviderMessage = ref('')
const settingsLoading = ref(false)
const settingsMessage = ref('')
const settingsError = ref('')
const manualBackupLoading = ref(false)
const manualBackupResult = ref('')
const backupIncludeDeleted = ref(false)
const llmProvider = ref<{
  provider: string
  baseUrl: string
  model: string
  apiKey: string
}>(
  {
    provider: 'ollama',
    baseUrl: '',
    model: '',
    apiKey: '',
  },
)
const defaultBackupHour = Number.parseInt(import.meta.env.VITE_BACKUP_HOUR ?? '3', 10)
const defaultBackupMinute = Number.parseInt(import.meta.env.VITE_BACKUP_MINUTE ?? '0', 10)

const formattedBackupHour = Number.isNaN(defaultBackupHour) ? 3 : defaultBackupHour
const formattedBackupMinute = Number.isNaN(defaultBackupMinute) ? 0 : defaultBackupMinute

async function checkApiHealth() {
  try {
    const response = await fetch(`${apiUrl.value}/api/health`)
    status.value = response.ok ? 'API 連線正常' : 'API 回應異常'
  } catch {
    status.value = 'API 無法連線'
  }
}

async function loadRadarAnalysis() {
  if (!caseId.value.trim()) {
    radarAnalysis.value = null
    return
  }

  radarLoading.value = true
  radarError.value = ''

  try {
    const response = await fetch(`${apiUrl.value}/api/cases/${encodeURIComponent(caseId.value)}/radar-analysis`)
    if (!response.ok) {
      throw new Error(`Radar 分析載入失敗（${response.status}）`)
    }

    radarAnalysis.value = await response.json()
  } catch (error) {
    radarError.value = error instanceof Error ? error.message : 'Radar 分析載入失敗'
    radarAnalysis.value = null
  } finally {
    radarLoading.value = false
  }
}

async function runLlmCompare() {
  if (!caseId.value.trim()) {
    return
  }

  llmCompareLoading.value = true
  llmCompareError.value = ''
  llmCompareResult.value = null

  try {
    const response = await fetch(`${apiUrl.value}/api/cases/${encodeURIComponent(caseId.value)}/llm-compare`, {
      method: 'POST',
    })
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `LLM Compare 載入失敗（${response.status}）`)
    }

    llmCompareResult.value = {
      status: payload?.llmCompare?.status ?? 'ready',
      officialScore: payload?.llmCompare?.officialScore,
      llmSuggestedScore: payload?.llmCompare?.llmSuggestedScore,
      scoreDiff: payload?.llmCompare?.scoreDiff,
      analysis: payload?.llmCompare?.analysis ?? '',
      provider: payload?.llmCompare?.provider ?? 'unknown',
    }
  } catch (error) {
    llmCompareError.value = error instanceof Error ? error.message : 'LLM Compare 載入失敗'
  } finally {
    llmCompareLoading.value = false
  }
}

async function loadDiagnostics() {
  diagnosticsLoading.value = true
  diagnosticsError.value = ''

  try {
    const response = await fetch(`${apiUrl.value}/api/diagnostics`)
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `診斷資訊載入失敗（${response.status}）`)
    }

    diagnosticsData.value = payload?.diagnostics ?? null
  } catch (error) {
    diagnosticsError.value = error instanceof Error ? error.message : '診斷資訊載入失敗'
    diagnosticsData.value = null
  } finally {
    diagnosticsLoading.value = false
  }
}

async function loadCommonSystems() {
  commonSystemsLoading.value = true
  commonSystemsError.value = ''

  try {
    const response = await fetch(`${apiUrl.value}/api/settings/common-systems`)
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `常用系統載入失敗（${response.status}）`)
    }

    const systems = payload?.items
    if (!Array.isArray(systems)) {
      throw new Error('常用系統回傳格式不正確')
    }

    commonSystems.value = systems
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  } catch (error) {
    commonSystemsError.value = error instanceof Error ? error.message : '常用系統載入失敗'
    commonSystems.value = []
  } finally {
    commonSystemsLoading.value = false
  }
}

function addCommonSystem() {
  const target = commonSystemDraft.value.trim()
  if (!target || commonSystems.value.includes(target)) {
    commonSystemDraft.value = ''
    return
  }

  commonSystems.value = [...commonSystems.value, target]
  commonSystemDraft.value = ''
}

function removeCommonSystem(index: number) {
  const next = [...commonSystems.value]
  next.splice(index, 1)
  commonSystems.value = next
}

async function loadLlmProviderConfig() {
  llmProviderLoading.value = true
  llmProviderError.value = ''

  try {
    const response = await fetch(`${apiUrl.value}/api/settings/llm-provider`)
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `LLM 提供者載入失敗（${response.status}）`)
    }

    if (payload?.config && typeof payload.config === 'object') {
      llmProvider.value = {
        provider: payload.config.provider ?? 'ollama',
        baseUrl: payload.config.baseUrl ?? '',
        model: payload.config.model ?? '',
        apiKey: payload.config.apiKey ?? '',
      }
    }
  } catch (error) {
    llmProviderError.value = error instanceof Error ? error.message : 'LLM 提供者載入失敗'
  } finally {
    llmProviderLoading.value = false
  }
}

async function saveLlmProvider() {
  llmProviderSaving.value = true
  llmProviderMessage.value = ''
  llmProviderError.value = ''

  try {
    const response = await fetch(`${apiUrl.value}/api/settings/llm-provider`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        provider: llmProvider.value.provider,
        baseUrl: llmProvider.value.baseUrl,
        model: llmProvider.value.model,
        apiKey: llmProvider.value.provider === 'openai-compatible' ? llmProvider.value.apiKey : undefined,
      }),
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: { message: 'LLM 提供者儲存失敗' } }))
      throw new Error(payload?.error?.message ?? `LLM 提供者儲存失敗（${response.status}）`)
    }

    llmProviderMessage.value = 'LLM 設定已儲存'
  } catch (error) {
    llmProviderError.value = error instanceof Error ? error.message : 'LLM 提供者儲存失敗'
  } finally {
    llmProviderSaving.value = false
  }
}

async function saveCommonSystems() {
  try {
    const response = await fetch(`${apiUrl.value}/api/settings/common-systems`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ systems: [...new Set(commonSystems.value)] }),
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: { message: '常用系統儲存失敗' } }))
      throw new Error(payload?.error?.message ?? `常用系統儲存失敗（${response.status}）`)
    }

    settingsMessage.value = '常用系統已儲存'
  } catch (error) {
    settingsError.value = error instanceof Error ? error.message : '常用系統儲存失敗'
  }
}

async function runManualBackup() {
  manualBackupLoading.value = true
  settingsError.value = ''
  settingsMessage.value = ''

  try {
    const query = new URLSearchParams({ mode: 'manual' })
    if (backupIncludeDeleted.value) {
      query.set('includeDeleted', 'true')
    }

    const response = await fetch(`${apiUrl.value}/api/backups/run?${query.toString()}`, { method: 'POST' })
    const payload = await response.json()

    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `備份執行失敗（${response.status}）`)
    }

    manualBackupResult.value = payload?.backup?.backupId ?? ''
    settingsMessage.value = `已建立 ${payload?.backup?.mode} 備份：${manualBackupResult.value}`
  } catch (error) {
    settingsError.value = error instanceof Error ? error.message : '備份執行失敗'
  } finally {
    manualBackupLoading.value = false
  }
}

async function loadSettings() {
  settingsLoading.value = true
  settingsError.value = ''
  settingsMessage.value = ''

  await Promise.allSettled([loadCommonSystems(), loadLlmProviderConfig()])
  settingsLoading.value = false
}

watch(() => caseId.value, loadRadarAnalysis)
onMounted(() => {
  void loadRadarAnalysis()
})
</script>

<template>
<main class="shell">
  <h1>Workflow Radar</h1>
  <p>API 連線位址：{{ apiUrl }}</p>
  <p>API 狀態：{{ status }}</p>
  <button type="button" @click="checkApiHealth">檢查 API 狀態</button>

  <h2>案例建議系統</h2>
  <label for="case-id">案例 ID</label>
  <input id="case-id" v-model="caseId" type="text" placeholder="輸入案例 ID" />
  <button type="button" @click="loadRadarAnalysis" :disabled="!caseId.trim()">載入 Radar 分析</button>

  <section v-if="radarLoading" aria-live="polite">載入 Radar 分析中...</section>
  <p v-else-if="radarError" role="alert">{{ radarError }}</p>
  <section v-else-if="radarAnalysis" aria-label="Radar 分析結果">
    <h3>Radar 分析</h3>
    <p v-if="radarAnalysis.scoreLocked">🔒 {{ radarAnalysis.scoreExplanation?.summary }}</p>
    <template v-else>
      <p>Friction Score：{{ radarAnalysis.score }}</p>
      <p>總耗時：{{ radarAnalysis.timings?.totalMinutes }} 分鐘</p>
      <p>最長路徑耗時：{{ radarAnalysis.timings?.longestPathMinutes }} 分鐘</p>
      <p>{{ radarAnalysis.scoreExplanation?.summary }}</p>
      <p>公式：{{ radarAnalysis.scoreExplanation?.formula }}</p>
      <ul>
        <li v-for="(value, key) in radarAnalysis.scoreExplanation?.componentBreakdown" :key="`comp-${String(key)}`">
          {{ String(key) }}：{{ value }}
        </li>
      </ul>
    </template>
    <p v-if="radarAnalysis.missingRequirements?.length">缺漏項目：{{ radarAnalysis.missingRequirements.join('、') }}</p>
  </section>

  <p v-if="radarAnalysis && !radarAnalysis.scoreLocked">
    <button type="button" @click="runLlmCompare" :disabled="!caseId.trim() || llmCompareLoading">執行 LLM Compare</button>
  </p>

  <section v-if="llmCompareLoading" aria-live="polite">LLM Compare 執行中...</section>
  <p v-else-if="llmCompareError" role="alert">{{ llmCompareError }}</p>
  <section v-else-if="llmCompareResult" aria-label="LLM Compare 結果">
    <h3>LLM Compare</h3>
    <p>提供者：{{ llmCompareResult.provider }}</p>
    <p>狀態：{{ llmCompareResult.status }}</p>
    <p>官方分數：{{ llmCompareResult.officialScore ?? '—' }}</p>
    <p>LLM 建議分數：{{ llmCompareResult.llmSuggestedScore ?? '—' }}</p>
    <p v-if="llmCompareResult.scoreDiff !== undefined">差距：{{ llmCompareResult.scoreDiff }}</p>
    <p>結構化摘要：{{ llmCompareResult.analysis }}</p>
  </section>

  <section aria-label="設定頁面">
    <h2>設定</h2>
    <p>
      <button type="button" @click="loadSettings" :disabled="settingsLoading">載入設定</button>
      <span v-if="settingsLoading" aria-live="polite">設定載入中...</span>
      <span v-if="settingsMessage">{{ settingsMessage }}</span>
      <span v-if="settingsError" role="alert">{{ settingsError }}</span>
    </p>

    <h3>常用系統</h3>
    <p v-if="commonSystemsLoading" aria-live="polite">載入常用系統中...</p>
    <p v-else-if="commonSystemsError" role="alert">{{ commonSystemsError }}</p>
    <template v-else>
      <ul>
        <li v-for="(system, index) in commonSystems" :key="`${system}-${index}`">
          {{ system }}
          <button type="button" @click="removeCommonSystem(index)">移除</button>
        </li>
      </ul>
      <p>
        <label for="new-common-system">新增常用系統</label>
        <input id="new-common-system" v-model="commonSystemDraft" type="text" placeholder="例如：ERP" />
        <button type="button" @click="addCommonSystem">加入</button>
      </p>
      <button type="button" @click="saveCommonSystems">保存常用系統</button>
    </template>

    <h3>LLM Provider</h3>
    <p v-if="llmProviderLoading" aria-live="polite">載入 LLM 設定中...</p>
    <p v-if="llmProviderMessage">{{ llmProviderMessage }}</p>
    <p v-else-if="llmProviderError" role="alert">{{ llmProviderError }}</p>
    <p>
      <label for="llm-provider-select">供應商</label>
      <select id="llm-provider-select" v-model="llmProvider.provider">
        <option value="ollama">ollama</option>
        <option value="openai-compatible">OpenAI 相容</option>
      </select>
    </p>
    <p>
      <label for="llm-provider-base-url">基礎網址</label>
      <input id="llm-provider-base-url" v-model="llmProvider.baseUrl" type="text" placeholder="http://127.0.0.1:11434" />
    </p>
    <p>
      <label for="llm-provider-model">模型</label>
      <input id="llm-provider-model" v-model="llmProvider.model" type="text" placeholder="qwen2.5" />
    </p>
    <p>
      <label for="llm-provider-api-key">API Key（openai-compatible）</label>
      <input id="llm-provider-api-key" v-model="llmProvider.apiKey" type="password" placeholder="sk-" />
    </p>
    <p>
      <button type="button" @click="saveLlmProvider" :disabled="llmProviderSaving">儲存 LLM 設定</button>
      <span v-if="llmProviderSaving" aria-live="polite">儲存中...</span>
    </p>

    <h3>備份設定</h3>
    <p>每日排程：每天 {{ formattedBackupHour }}:{{ String(formattedBackupMinute).padStart(2, '0') }}</p>
    <p>
      <label for="backup-include-deleted">
        <input id="backup-include-deleted" v-model="backupIncludeDeleted" type="checkbox" />
        將刪除案例一併備份
      </label>
    </p>
    <p>
      <button id="run-manual-backup" type="button" @click="runManualBackup" :disabled="manualBackupLoading">
        立即備份
      </button>
      <span v-if="manualBackupLoading" aria-live="polite">備份中...</span>
    </p>

    <h2>系統診斷</h2>
    <button type="button" @click="loadDiagnostics">載入診斷資訊</button>
    <section v-if="diagnosticsLoading" aria-live="polite">載入診斷資訊中...</section>
    <p v-else-if="diagnosticsError" role="alert">{{ diagnosticsError }}</p>
    <section v-else-if="diagnosticsData" aria-label="系統診斷結果">
      <h3>SQLite 狀態</h3>
      <p>根目錄：{{ diagnosticsData.sqlite.root }}</p>
      <p>資料庫：{{ diagnosticsData.sqlite.databasePath }}</p>
      <p>是否存在：{{ diagnosticsData.sqlite.exists ? '是' : '否' }}</p>

      <h3>備份狀態</h3>
      <p>備份根目錄：{{ diagnosticsData.backups.root }}</p>
      <p>manual：共 {{ diagnosticsData.backups.manual.count }} 筆，最新 {{ diagnosticsData.backups.manual.latest ?? '無' }}</p>
      <p v-if="diagnosticsData.backups.manual.path">最新路徑：{{ diagnosticsData.backups.manual.path }}</p>
      <p>scheduled：共 {{ diagnosticsData.backups.scheduled.count }} 筆，最新 {{ diagnosticsData.backups.scheduled.latest ?? '無' }}</p>
      <p v-if="diagnosticsData.backups.scheduled.path">最新路徑：{{ diagnosticsData.backups.scheduled.path }}</p>

      <h3>LLM 狀態</h3>
      <p>已設定：{{ diagnosticsData.llm.configured ? '是' : '否' }}</p>
      <p>供應商：{{ diagnosticsData.llm.provider?.provider ?? '未設定' }}</p>
      <p>基礎網址：{{ diagnosticsData.llm.provider?.baseUrl ?? '—' }}</p>
      <p>模型：{{ diagnosticsData.llm.provider?.model ?? '—' }}</p>
    </section>
  </section>

  <SystemSuggestionPanel :case-id="caseId" :api-base-url="apiUrl" />
  <RevisionSuggestionPanel :case-id="caseId" :api-base-url="apiUrl" />
  <WorkflowGraphEditor :case-id="caseId" :api-base-url="apiUrl" />
</main>
</template>

<style scoped>
.shell {
  margin: 2rem;
  font-family: Inter, system-ui, Arial, sans-serif;
}
</style>
