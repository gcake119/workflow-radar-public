<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { WorkflowGraph, WorkflowNode, WorkflowEdge } from '../../../packages/shared/src/types'

interface Props {
  caseId: string
  apiBaseUrl?: string
}

const props = withDefaults(defineProps<Props>(), {
  apiBaseUrl: 'http://127.0.0.1:8787',
})

const hasCaseId = computed(() => props.caseId.trim().length > 0)
const serviceBaseUrl = computed(() => props.apiBaseUrl)
const workflow = ref<WorkflowGraph>({ nodes: [], edges: [], layout: {} })
const loading = ref(false)
const errorMessage = ref('')
const newNodeTitle = ref('')
const newNodeType = ref<WorkflowNode['type']>('task')
const newEdgeFrom = ref('')
const newEdgeTo = ref('')
const newEdgeLabel = ref('')
const draggingNodeId = ref<string | null>(null)
const dragOffsetX = ref(0)
const dragOffsetY = ref(0)
const outlineText = ref('')
const parsedGraphPreview = ref<WorkflowGraph | null>(null)
const parseErrorMessage = ref('')

const nodeOptions = computed(() => workflow.value.nodes.map((node) => ({ value: node.id, label: `${node.title}（${node.id}）` })))

function normalizeLayout(nodeId: string) {
  const existing = workflow.value.layout[nodeId]
  if (!existing || typeof existing.x !== 'number' || typeof existing.y !== 'number') {
    workflow.value.layout[nodeId] = { x: 0, y: 0 }
  }
}

function nextNodeId(): string {
  const existing = workflow.value.nodes.map((node) => Number.parseInt(node.id.replace(/^n/, ''), 10)).filter((value) => Number.isFinite(value))
  const max = existing.length === 0 ? 0 : Math.max(...existing)
  return `n${max + 1}`
}

function resetDraft(graph: WorkflowGraph | null) {
  if (!graph) {
    workflow.value = { nodes: [], edges: [], layout: {} }
    parsedGraphPreview.value = null
    return
  }

  workflow.value = {
    nodes: graph.nodes.map((node) => ({ ...node })),
    edges: graph.edges.map((edge) => ({ ...edge })),
    layout: { ...graph.layout },
  }

  for (const node of workflow.value.nodes) {
    normalizeLayout(node.id)
  }
  parsedGraphPreview.value = null
}

function setDefaultLayout() {
  workflow.value.nodes.forEach((node, index) => {
    workflow.value.layout[node.id] = workflow.value.layout[node.id] ?? { x: 140 * index, y: 0 }
  })
}

function addNode() {
  const title = newNodeTitle.value.trim()
  if (!title) {
    return
  }
  const id = nextNodeId()
  workflow.value.nodes.push({
    id,
    type: newNodeType.value,
    title,
    systems: [],
    hasWindowSwitching: false,
    hasDataTransfer: false,
    requiresJudgment: false,
  })
  normalizeLayout(id)
  newNodeTitle.value = ''
}

function removeNode(nodeId: string) {
  workflow.value.nodes = workflow.value.nodes.filter((node) => node.id !== nodeId)
  workflow.value.edges = workflow.value.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId)
  delete workflow.value.layout[nodeId]
}

function removeEdge(edgeId: string) {
  workflow.value.edges = workflow.value.edges.filter((edge) => edge.id !== edgeId)
}

function addEdge() {
  if (!newEdgeFrom.value || !newEdgeTo.value) {
    return
  }

  const edgeId = `e${workflow.value.edges.length + 1}`
  const edge: WorkflowEdge = {
    id: edgeId,
    from: newEdgeFrom.value,
    to: newEdgeTo.value,
    label: newEdgeLabel.value.trim() || undefined,
  }

  workflow.value.edges.push(edge)
  newEdgeFrom.value = ''
  newEdgeTo.value = ''
  newEdgeLabel.value = ''
}

function startNodeDrag(nodeId: string, event: PointerEvent) {
  if (event.button !== 0) {
    return
  }

  const point = workflow.value.layout[nodeId] ?? { x: 0, y: 0 }
  draggingNodeId.value = nodeId
  dragOffsetX.value = event.clientX - point.x
  dragOffsetY.value = event.clientY - point.y
  event.preventDefault()
}

function moveDraggedNode(event: PointerEvent) {
  if (!draggingNodeId.value) {
    return
  }

  const nodeId = draggingNodeId.value
  workflow.value.layout[nodeId] = {
    x: event.clientX - dragOffsetX.value,
    y: event.clientY - dragOffsetY.value,
  }
}

function stopNodeDrag() {
  draggingNodeId.value = null
}

function clearParsedGraphPreview() {
  parsedGraphPreview.value = null
}

async function parseOutline() {
  if (!hasCaseId.value) {
    return
  }

  const rawText = outlineText.value.trim()
  if (!rawText) {
    parseErrorMessage.value = '請先輸入流程大綱'
    return
  }

  loading.value = true
  parseErrorMessage.value = ''

  try {
    const response = await fetch(`${serviceBaseUrl.value}/api/workflow/parse-outline`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ outline: rawText }),
    })

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } }
      throw new Error(body.error?.message ?? `大綱解析失敗（${response.status}）`)
    }

    const body = (await response.json()) as { workflowGraph: WorkflowGraph }
    parsedGraphPreview.value = body.workflowGraph
  } catch (error) {
    parseErrorMessage.value = error instanceof Error ? error.message : '大綱解析失敗'
  } finally {
    loading.value = false
  }
}

function applyParsedGraph() {
  if (!parsedGraphPreview.value) {
    return
  }

  const nextGraph = parsedGraphPreview.value
  workflow.value = {
    nodes: nextGraph.nodes.map((node) => ({ ...node })),
    edges: nextGraph.edges.map((edge) => ({ ...edge })),
    layout: { ...nextGraph.layout },
  }
  for (const node of workflow.value.nodes) {
    normalizeLayout(node.id)
  }
  setDefaultLayout()
  parsedGraphPreview.value = null
}

async function loadGraph() {
  if (!hasCaseId.value) {
    workflow.value = { nodes: [], edges: [], layout: {} }
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    const response = await fetch(`${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/workflow-graph`)
    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`案例不存在（${response.status}）`)
      }
      throw new Error(`載入流程失敗（${response.status}）`)
    }

    const body = (await response.json()) as { workflowGraph: WorkflowGraph | null }
    resetDraft(body.workflowGraph)
    setDefaultLayout()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '載入流程失敗'
    workflow.value = { nodes: [], edges: [], layout: {} }
  } finally {
    loading.value = false
  }
}

async function saveGraph() {
  if (!hasCaseId.value) {
    return
  }

  loading.value = true
  errorMessage.value = ''

  try {
    const response = await fetch(`${serviceBaseUrl.value}/api/cases/${encodeURIComponent(props.caseId)}/workflow-graph`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ workflowGraph: workflow.value }),
    })

    if (!response.ok) {
      throw new Error(`儲存流程失敗（${response.status}）`)
    }

    const body = (await response.json()) as { workflowGraph: WorkflowGraph }
    resetDraft(body.workflowGraph)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '儲存流程失敗'
  } finally {
    loading.value = false
  }
}

function updateNodeLayout(nodeId: string, axis: 'x' | 'y', rawValue: string) {
  const value = Number.parseInt(rawValue, 10)
  if (!Number.isFinite(value)) {
    return
  }
  const point = workflow.value.layout[nodeId] ?? { x: 0, y: 0 }
  workflow.value.layout[nodeId] = {
    ...point,
    [axis]: value,
  }
}

watch(() => props.caseId, loadGraph)
onMounted(() => {
  loadGraph()
  window.addEventListener('pointermove', moveDraggedNode)
  window.addEventListener('pointerup', stopNodeDrag)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', moveDraggedNode)
  window.removeEventListener('pointerup', stopNodeDrag)
  draggingNodeId.value = null
  parsedGraphPreview.value = null
})
</script>

<template>
  <section class="workflow-editor" aria-label="流程圖編輯器">
    <h2>流程圖編輯</h2>

    <p v-if="!hasCaseId">請先輸入案例 ID</p>
    <template v-else>
      <button type="button" @click="loadGraph">重新載入流程</button>

      <div v-if="loading">載入中...</div>
      <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>

      <section aria-label="大綱重解析區" class="panel">
        <h3>重新解析大綱</h3>
        <label for="outline-text">流程大綱</label>
        <textarea id="outline-text" v-model="outlineText" rows="4" />
        <button type="button" @click="parseOutline">解析大綱</button>
        <p v-if="parseErrorMessage" role="alert">{{ parseErrorMessage }}</p>

        <div v-if="parsedGraphPreview">
          <p data-testid="parsed-graph-summary">
            已解析結果：{{ parsedGraphPreview.nodes.length }} 節點 / {{ parsedGraphPreview.edges.length }} 連線
          </p>
          <button type="button" @click="applyParsedGraph">確認覆蓋流程圖</button>
          <button type="button" @click="clearParsedGraphPreview">取消套用</button>
        </div>
      </section>

      <section aria-label="新增節點區" class="panel">
        <h3>節點</h3>
        <label for="new-node-title">節點標題</label>
        <input id="new-node-title" v-model="newNodeTitle" type="text" />

        <label for="new-node-type">節點類型</label>
        <select id="new-node-type" v-model="newNodeType">
          <option value="start">start</option>
          <option value="task">task</option>
          <option value="decision">decision</option>
          <option value="end">end</option>
        </select>

        <button type="button" @click="addNode">新增節點</button>

        <ul>
          <li
            v-for="node in workflow.nodes"
            :key="node.id"
            class="node-item"
            :style="{ left: `${workflow.layout[node.id]?.x ?? 0}px`, top: `${workflow.layout[node.id]?.y ?? 0}px` }"
            :data-node-id="node.id"
            :class="{ dragging: draggingNodeId === node.id }"
            @pointerdown.self="(event) => startNodeDrag(node.id, event)"
          >
            <label :for="`node-title-${node.id}`">{{ node.id }} 名稱</label>
            <input :id="`node-title-${node.id}`" v-model="node.title" type="text" />

            <label :for="`layout-x-${node.id}`">x</label>
            <input
              :id="`layout-x-${node.id}`"
              type="number"
              :value="workflow.layout[node.id]?.x ?? 0"
              @change="(event) => updateNodeLayout(node.id, 'x', (event.target as HTMLInputElement).value)"
            />
            <label :for="`layout-y-${node.id}`">y</label>
            <input
              :id="`layout-y-${node.id}`"
              type="number"
              :value="workflow.layout[node.id]?.y ?? 0"
              @change="(event) => updateNodeLayout(node.id, 'y', (event.target as HTMLInputElement).value)"
            />

            <button type="button" @click="removeNode(node.id)">刪除節點</button>
          </li>
        </ul>
      </section>

      <section aria-label="連線編輯區" class="panel">
        <h3>連線</h3>
        <label for="new-edge-from">起點</label>
        <select id="new-edge-from" v-model="newEdgeFrom">
          <option value="">請選擇起點</option>
          <option v-for="option in nodeOptions" :key="`from-${option.value}`" :value="option.value">
            {{ option.label }}
          </option>
        </select>

        <label for="new-edge-to">終點</label>
        <select id="new-edge-to" v-model="newEdgeTo">
          <option value="">請選擇終點</option>
          <option v-for="option in nodeOptions" :key="`to-${option.value}`" :value="option.value">
            {{ option.label }}
          </option>
        </select>

        <label for="new-edge-label">標籤</label>
        <input id="new-edge-label" v-model="newEdgeLabel" type="text" />

        <button type="button" @click="addEdge">新增連線</button>

        <ul>
          <li v-for="edge in workflow.edges" :key="edge.id" :data-edge-id="edge.id">
            <span>{{ edge.from }} → {{ edge.to }} {{ edge.label ? `（${edge.label}）` : '' }}</span>
            <button type="button" @click="removeEdge(edge.id)">刪除連線</button>
          </li>
        </ul>
      </section>

      <button type="button" @click="saveGraph">儲存版面與連線</button>
    </template>
  </section>
</template>

<style scoped>
.workflow-editor {
  margin-top: 1rem;
}

.panel {
  margin-top: 1rem;
}

ul {
  padding-left: 1rem;
  position: relative;
  min-height: 2.5rem;
}

li {
  margin: 0.5rem 0;
}

.node-item {
  cursor: grab;
  position: absolute;
}

.node-item.dragging {
  cursor: grabbing;
}
</style>
