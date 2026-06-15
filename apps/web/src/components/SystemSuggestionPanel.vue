<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

interface SuggestionResponse {
  caseId: string
  items: string[]
}

const props = withDefaults(
  defineProps<{
    caseId: string
    apiBaseUrl?: string
  }>(),
  {
    apiBaseUrl: 'http://127.0.0.1:8787',
  },
)

const query = ref('')
const suggestions = ref<string[]>([])
const loading = ref(false)
const errorMessage = ref('')

const hasCaseId = computed(() => props.caseId.trim().length > 0)
const serviceBaseUrl = computed(() => props.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)

async function loadSuggestions() {
  if (!hasCaseId.value) {
    suggestions.value = []
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    const normalizedQuery = query.value.trim()
    const suffix = normalizedQuery ? `?q=${encodeURIComponent(normalizedQuery)}` : ''
    const response = await fetch(
      `${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/system-suggestions${suffix}`,
    )

    if (!response.ok) {
      throw new Error(`無法取得建議清單（${response.status}）`)
    }

    const body = (await response.json()) as SuggestionResponse
    suggestions.value = body.items ?? []
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '讀取建議清單失敗'
    suggestions.value = []
  } finally {
    loading.value = false
  }
}

watch([() => props.caseId, query], loadSuggestions)
onMounted(loadSuggestions)
</script>

<template>
  <section v-if="hasCaseId" class="system-suggestion-panel" aria-label="系統建議面板">
    <label for="system-suggestion-query">搜尋建議系統</label>
    <input
      id="system-suggestion-query"
      v-model="query"
      type="search"
      placeholder="輸入關鍵字，例如 ERP"
      aria-label="搜尋建議系統"
    />

    <div v-if="loading" aria-live="polite">讀取中...</div>
    <p v-else-if="errorMessage" role="alert">{{ errorMessage }}</p>
    <ul v-else>
      <li v-for="item in suggestions" :key="item" data-testid="suggestion-item">{{ item }}</li>
      <li v-if="suggestions.length === 0">尚無建議系統</li>
    </ul>
  </section>

  <p v-else>請先輸入案例 ID</p>
</template>

<style scoped>
.system-suggestion-panel {
  margin-top: 1rem;
}

ul {
  margin: 0.5rem 0;
  padding-left: 1.25rem;
}

input {
  display: block;
  margin-top: 0.25rem;
  margin-bottom: 0.5rem;
}
</style>
