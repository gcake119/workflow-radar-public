<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

type RevisionSuggestionStatus = 'pending' | 'accepted' | 'rejected'

interface RevisionSuggestion {
  id: string
  source: string
  content: string
  status: RevisionSuggestionStatus
  note?: string
}

interface Props {
  caseId: string
  apiBaseUrl?: string
}

const props = withDefaults(defineProps<Props>(), {
  apiBaseUrl: 'http://127.0.0.1:8787',
})

const serviceBaseUrl = computed(() => props.apiBaseUrl)
const hasCaseId = computed(() => props.caseId.trim().length > 0)
const loading = ref(false)
const errorMessage = ref('')
const items = ref<RevisionSuggestion[]>([])
const newSuggestionSource = ref('')
const newSuggestionContent = ref('')
const newSuggestionNote = ref('')
const noteDrafts = ref<Record<string, string>>({})

type SuggestionResponse = {
  revisionSuggestion?: RevisionSuggestion
  suggestion?: RevisionSuggestion
  items?: RevisionSuggestion[]
}

function normalizeSuggestions(payload: SuggestionResponse): RevisionSuggestion[] {
  if (Array.isArray(payload.items)) {
    return payload.items
  }

  const suggestion = payload.revisionSuggestion ?? payload.suggestion
  return suggestion ? [suggestion] : []
}

function readPayload(value: unknown): SuggestionResponse {
  return (value ?? {}) as SuggestionResponse
}

async function loadSuggestions() {
  if (!hasCaseId.value) {
    items.value = []
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    const response = await fetch(`${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/revision-suggestions`)
    if (!response.ok) {
      throw new Error(`載入修正建議失敗（${response.status}）`)
    }
    const payload = readPayload(await response.json())
    const nextItems = normalizeSuggestions(payload)
    items.value = nextItems
    nextItems.forEach((item) => {
      syncNoteDraft(item.id, item.note)
    })
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '載入修正建議失敗'
    items.value = []
  } finally {
    loading.value = false
  }
}

function upsertSuggestion(nextSuggestion: RevisionSuggestion) {
  noteDrafts.value[nextSuggestion.id] = nextSuggestion.note ?? ''
  const index = items.value.findIndex((item) => item.id === nextSuggestion.id)
  if (index >= 0) {
    items.value[index] = nextSuggestion
  } else {
    items.value.unshift(nextSuggestion)
  }
}

async function addSuggestion() {
  if (!hasCaseId.value) {
    return
  }

  const source = newSuggestionSource.value.trim()
  const content = newSuggestionContent.value.trim()
  if (!source || !content) {
    errorMessage.value = '請輸入修正建議來源與內容'
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    const response = await fetch(`${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/revision-suggestions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        source,
        content,
        note: newSuggestionNote.value.trim() || undefined,
      }),
    })

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(payload?.error?.message ?? `新增修正建議失敗（${response.status}）`)
    }

    const payload = readPayload(await response.json())
    const nextItems = normalizeSuggestions(payload)
    if (nextItems.length) {
      nextItems.forEach(upsertSuggestion)
    } else {
      const fallback = payload.revisionSuggestion ?? payload.suggestion
      if (fallback) {
        upsertSuggestion(fallback)
      } else {
        items.value = [...items.value]
      }
    }

    newSuggestionSource.value = ''
    newSuggestionContent.value = ''
    newSuggestionNote.value = ''
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '新增修正建議失敗'
  } finally {
    loading.value = false
  }
}

function syncNoteDraft(suggestionId: string, note: string | undefined) {
  noteDrafts.value[suggestionId] = note ?? ''
}

function updateNoteDraft(suggestionId: string, note: string) {
  noteDrafts.value[suggestionId] = note
}

async function updateSuggestionStatus(suggestionId: string, status: RevisionSuggestion['status']) {
  if (!hasCaseId.value) {
    return
  }

  try {
    const response = await fetch(
      `${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/revision-suggestions/${encodeURIComponent(suggestionId)}`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status }),
      },
    )
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(payload?.error?.message ?? `更新建議狀態失敗（${response.status}）`)
    }

    const payload = readPayload(await response.json())
    const updated = normalizeSuggestions(payload)[0]
    if (updated) {
      syncNoteDraft(updated.id, updated.note)
      upsertSuggestion(updated)
    } else {
      const item = items.value.find((item) => item.id === suggestionId)
      if (item) {
        item.status = status
        upsertSuggestion(item)
      }
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '更新建議狀態失敗'
  }
}

async function saveSuggestionNote(suggestionId: string, note: string) {
  if (!hasCaseId.value) {
    return
  }

  try {
    const response = await fetch(
      `${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/revision-suggestions/${encodeURIComponent(suggestionId)}`,
      {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ note }),
      },
    )
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(payload?.error?.message ?? `儲存備註失敗（${response.status}）`)
    }

    const payload = readPayload(await response.json())
    const updated = normalizeSuggestions(payload)[0]
    if (updated) {
      syncNoteDraft(updated.id, updated.note)
      upsertSuggestion(updated)
    } else {
      const item = items.value.find((item) => item.id === suggestionId)
      if (item) {
        item.note = note
        syncNoteDraft(item.id, item.note)
        upsertSuggestion(item)
      }
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '儲存備註失敗'
  }
}

onMounted(() => {
  void loadSuggestions()
})
watch(() => props.caseId, () => {
  void loadSuggestions()
})
</script>

<template>
<section class="revision-suggestion-panel" :class="{ empty: items.length === 0 }">
  <h3>案例修正建議</h3>
  <p v-if="!caseId.trim()" role="note">請先輸入案例 ID 後載入修正建議。</p>

  <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
  <section v-if="loading" aria-live="polite">載入修正建議中...</section>

  <section v-if="caseId.trim()">
    <h4>新增修正建議</h4>
    <label for="revision-source">建議來源</label>
    <input id="revision-source" v-model="newSuggestionSource" type="text" placeholder="例如：法規、業務、主管意見" />
    <label for="revision-content">建議內容</label>
    <textarea id="revision-content" v-model="newSuggestionContent" rows="3" placeholder="輸入修正建議摘要"></textarea>
    <label for="revision-note">備註</label>
    <textarea id="revision-note" v-model="newSuggestionNote" rows="2" placeholder="可選：補充判斷依據"></textarea>
    <p>
      <button type="button" @click="addSuggestion" :disabled="loading">新增修正建議</button>
    </p>

    <h4>修正建議列表</h4>
    <p v-if="!items.length" role="status">目前尚無修正建議。</p>
    <ul v-else>
      <li
        v-for="item in items"
        :key="item.id"
        :data-suggestion-id="item.id"
        data-testid="revision-suggestion-row"
      >
        <p><strong>來源：</strong>{{ item.source }}</p>
        <p><strong>內容：</strong>{{ item.content }}</p>
        <p><strong>狀態：</strong>{{ item.status }}</p>
        <p><strong>備註：</strong>{{ item.note || '—' }}</p>
        <fieldset>
          <legend>狀態設定</legend>
          <label :for="`revision-status-${item.id}-pending`">
            <input
              :id="`revision-status-${item.id}-pending`"
              type="radio"
              :name="`revision-status-${item.id}`"
              value="pending"
              :data-testid="`revision-status-${item.id}-pending`"
              :checked="item.status === 'pending'"
              @change="updateSuggestionStatus(item.id, 'pending')"
            />
            待確認
          </label>
          <label :for="`revision-status-${item.id}-accepted`">
            <input
              :id="`revision-status-${item.id}-accepted`"
              type="radio"
              :name="`revision-status-${item.id}`"
              value="accepted"
              :data-testid="`revision-status-${item.id}-accepted`"
              :checked="item.status === 'accepted'"
              @change="updateSuggestionStatus(item.id, 'accepted')"
            />
            接受
          </label>
          <label :for="`revision-status-${item.id}-rejected`">
            <input
              :id="`revision-status-${item.id}-rejected`"
              type="radio"
              :name="`revision-status-${item.id}`"
              value="rejected"
              :data-testid="`revision-status-${item.id}-rejected`"
              :checked="item.status === 'rejected'"
              @change="updateSuggestionStatus(item.id, 'rejected')"
            />
            不接受
          </label>
        </fieldset>
        <label :for="`revision-note-${item.id}`">備註</label>
        <textarea
          :id="`revision-note-${item.id}`"
          :value="noteDrafts[item.id] ?? item.note ?? ''"
          rows="2"
          @input="
            updateNoteDraft(item.id, ($event.target as HTMLTextAreaElement | null)?.value ?? '')
          "
        ></textarea>
        <p>
          <button type="button" @click="saveSuggestionNote(item.id, noteDrafts[item.id] ?? item.note ?? '')">
            儲存備註
          </button>
        </p>
      </li>
    </ul>
  </section>
</section>
</template>

<style scoped>
.revision-suggestion-panel {
  margin-top: 2rem;
}

.revision-suggestion-panel ul {
  padding-left: 1rem;
}

.revision-suggestion-panel li {
  list-style: none;
  margin: 0.6rem 0;
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0.8rem;
}

.revision-suggestion-panel fieldset {
  border: 0;
  margin: 0.5rem 0;
  padding: 0;
}
</style>
