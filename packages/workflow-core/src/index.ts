import type {
  WorkflowEdge,
  WorkflowGraph,
  WorkflowGraphStorageRecord,
  WorkflowGraphStorageRow,
  WorkflowNode,
  WorkflowNodeType,
} from '../../../packages/shared/src/types'

type FrequencyValue = 'daily' | 'weekly' | 'monthly' | 'irregular'

const VALID_NODE_TYPES: ReadonlySet<WorkflowNodeType> = new Set(['start', 'task', 'decision', 'end'])

export function isWorkflowNodeType(value: unknown): value is WorkflowNodeType {
  return typeof value === 'string' && VALID_NODE_TYPES.has(value as WorkflowNodeType)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isWorkflowNode(value: unknown): value is WorkflowNode {
  if (!value || typeof value !== 'object') {
    return false
  }

  const node = value as Record<string, unknown>
  if (!node.id || typeof node.id !== 'string' || node.id.trim().length === 0) {
    return false
  }

  if (!isWorkflowNodeType(node.type)) {
    return false
  }

  if (!node.title || typeof node.title !== 'string' || node.title.trim().length === 0) {
    return false
  }

  if (!Array.isArray(node.systems) || !node.systems.every((item) => typeof item === 'string')) {
    return false
  }

  if (typeof node.estimatedMinutes !== 'undefined' && !isFiniteNumber(node.estimatedMinutes)) {
    return false
  }

  if (typeof node.hasWindowSwitching !== 'boolean' || typeof node.hasDataTransfer !== 'boolean' || typeof node.requiresJudgment !== 'boolean') {
    return false
  }

  if (node.description !== undefined && typeof node.description !== 'string') {
    return false
  }

  if (node.painFlags !== undefined) {
    if (!node.painFlags || typeof node.painFlags !== 'object') {
      return false
    }

    const painFlags = node.painFlags as Record<string, unknown>
    if (
      typeof painFlags.duplicate !== 'boolean' ||
      typeof painFlags.rework !== 'boolean' ||
      typeof painFlags.missingInput !== 'boolean'
    ) {
      return false
    }
  }

  return true
}

function isWorkflowEdge(value: unknown): value is WorkflowEdge {
  if (!value || typeof value !== 'object') {
    return false
  }

  const edge = value as Record<string, unknown>
  if (!edge.id || typeof edge.id !== 'string' || edge.id.trim().length === 0) {
    return false
  }

  if (!edge.from || typeof edge.from !== 'string' || edge.from.trim().length === 0) {
    return false
  }

  if (!edge.to || typeof edge.to !== 'string' || edge.to.trim().length === 0) {
    return false
  }

  if (edge.label !== undefined && typeof edge.label !== 'string') {
    return false
  }

  return true
}

export function isWorkflowGraph(value: unknown): value is WorkflowGraph {
  if (!value || typeof value !== 'object') {
    return false
  }

  const graph = value as Record<string, unknown>
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !graph.layout || typeof graph.layout !== 'object') {
    return false
  }

  if (!graph.nodes.every(isWorkflowNode)) {
    return false
  }

  if (!graph.edges.every(isWorkflowEdge)) {
    return false
  }

  const nodeIds = new Set<string>()
  for (const node of graph.nodes) {
    if (nodeIds.has(node.id)) {
      return false
    }
    nodeIds.add(node.id)
  }

  if (!Object.values(graph.layout).every((value) => {
    if (!value || typeof value !== 'object') {
      return false
    }
    const point = value as Record<string, unknown>
    return isFiniteNumber(point.x) && isFiniteNumber(point.y)
  })) {
    return false
  }

  for (const edge of graph.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      return false
    }
  }

  return true
}

export function assertWorkflowGraph(value: unknown, errorMessage = 'Invalid WorkflowGraph'): WorkflowGraph {
  if (!isWorkflowGraph(value)) {
    throw new Error(errorMessage)
  }
  return value
}

export type VisualWorkflowGraphValidationCode = 'DECISION_EDGE_MISSING_LABEL' | 'ISOLATED_NODE'

export interface VisualWorkflowGraphValidationError {
  code: VisualWorkflowGraphValidationCode
  message: string
  nodeId: string
}

export interface VisualWorkflowGraphValidationSuccess {
  ok: true
}

export interface VisualWorkflowGraphValidationFailure {
  ok: false
  error: VisualWorkflowGraphValidationError
}

export type ReworkLoop = string[]

export type VisualWorkflowGraphValidationResult = VisualWorkflowGraphValidationSuccess | VisualWorkflowGraphValidationFailure

export interface FrictionScoreComponents {
  stepScore: number
  systemScore: number
  switchingScore: number
  transferScore: number
  judgmentScore: number
  timeScore: number
  frequencyBonus: number
  reworkScore: number
}

export interface FrictionScoreResult {
  score: number
  components: FrictionScoreComponents
  formula: string
  detail: {
    nodeCount: number
    uniqueSystemCount: number
    windowSwitchNodeCount: number
    dataTransferNodeCount: number
    judgmentNodeCount: number
    totalMinutes: number
    frequency: FrequencyValue | undefined
    reworkLoopCount: number
  }
}

export interface WorkflowTiming {
  totalMinutes: number
  longestPathMinutes: number
}

export interface PainPointSummary {
  duplicateNodes: string[]
  reworkNodes: string[]
  missingInputNodes: string[]
}

export function detectReworkLoops(graph: WorkflowGraph): ReworkLoop[] {
  const adjacency = new Map<string, string[]>()
  const nodeMap = new Map<string, WorkflowNode>()
  const state = new Map<string, 0 | 1 | 2>()
  const loops = new Map<string, ReworkLoop>()

  for (const node of graph.nodes) {
    state.set(node.id, 0)
    adjacency.set(node.id, [])
    nodeMap.set(node.id, node)
  }

  for (const edge of graph.edges) {
    const fromBucket = adjacency.get(edge.from)
    if (fromBucket) {
      fromBucket.push(edge.to)
    }
  }

  const stack: string[] = []
  const stackIndex = new Map<string, number>()

  const canonicalize = (cycle: string[]): string => {
    if (cycle.length === 0) {
      return ''
    }

    const candidates = cycle.map((_, startIndex) => {
      const rotated = [...cycle.slice(startIndex), ...cycle.slice(0, startIndex)]
      return rotated.join('|')
    })

    return candidates.sort()[0] ?? ''
  }

  const visit = (nodeId: string): void => {
    state.set(nodeId, 1)
    stackIndex.set(nodeId, stack.length)
    stack.push(nodeId)

    for (const nextId of adjacency.get(nodeId) ?? []) {
      const nextState = state.get(nextId)
      if (nextState === 2) {
        continue
      }

      if (nextState === 0) {
        visit(nextId)
        continue
      }

      const cycleStart = stackIndex.get(nextId)
      if (cycleStart === undefined) {
        continue
      }

      const cycleIds = stack.slice(cycleStart)
      const key = canonicalize(cycleIds)
      if (key && !loops.has(key)) {
        loops.set(
          key,
          cycleIds.map((id) => {
            const node = nodeMap.get(id)
            return node ? node.title : id
          }),
        )
      }
    }

    stack.pop()
    stackIndex.delete(nodeId)
    state.set(nodeId, 2)
  }

  for (const node of graph.nodes) {
    if (!state.has(node.id)) {
      continue
    }
    if (state.get(node.id) === 0) {
      visit(node.id)
    }
  }

  return [...loops.values()]
}

function countUniqueSystemCount(graph: WorkflowGraph): number {
  const systems = new Set<string>()

  for (const node of graph.nodes) {
    for (const system of node.systems) {
      const normalized = system.trim().toLowerCase()
      if (normalized.length > 0) {
        systems.add(normalized)
      }
    }
  }

  return systems.size
}

function countOutgoing(graph: WorkflowGraph): Record<string, WorkflowEdge[]> {
  const outgoing: Record<string, WorkflowEdge[]> = {}
  for (const node of graph.nodes) {
    outgoing[node.id] = []
  }

  for (const edge of graph.edges) {
    outgoing[edge.from] = outgoing[edge.from] ?? []
    outgoing[edge.from].push(edge)
  }

  return outgoing
}

export function summarizeCasePainFlags(graph: WorkflowGraph): PainPointSummary {
  const result: PainPointSummary = {
    duplicateNodes: [],
    reworkNodes: [],
    missingInputNodes: [],
  }

  for (const node of graph.nodes) {
    if (!node.painFlags) {
      continue
    }

    if (node.painFlags.duplicate) {
      result.duplicateNodes.push(node.title)
    }
    if (node.painFlags.rework) {
      result.reworkNodes.push(node.title)
    }
    if (node.painFlags.missingInput) {
      result.missingInputNodes.push(node.title)
    }
  }

  return result
}

function sumNodeMinutes(graph: WorkflowGraph): number {
  return graph.nodes.reduce((acc, node) => {
    if (typeof node.estimatedMinutes === 'number' && Number.isFinite(node.estimatedMinutes) && node.estimatedMinutes > 0) {
      return acc + node.estimatedMinutes
    }

    return acc
  }, 0)
}

function maxPathMinutesFrom(
  nodeId: string,
  outgoing: Record<string, WorkflowEdge[]>,
  nodesById: Map<string, WorkflowNode>,
  visited: Set<string>,
): number {
  const node = nodesById.get(nodeId)
  if (!node) {
    return 0
  }

  visited.add(nodeId)
  const outgoingEdges = outgoing[nodeId] ?? []
  let longestSuffix = 0

  for (const edge of outgoingEdges) {
    if (visited.has(edge.to)) {
      continue
    }

    const branch = maxPathMinutesFrom(edge.to, outgoing, nodesById, visited)
    if (branch > longestSuffix) {
      longestSuffix = branch
    }
  }

  visited.delete(nodeId)

  const currentMinutes = typeof node.estimatedMinutes === 'number' && Number.isFinite(node.estimatedMinutes)
    ? node.estimatedMinutes
    : 0

  return currentMinutes + longestSuffix
}

export function calculateWorkflowTiming(graph: WorkflowGraph): WorkflowTiming {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node] as const))
  const outgoing = countOutgoing(graph)

  let totalMinutes = sumNodeMinutes(graph)
  let longestPathMinutes = 0

  if (graph.nodes.length === 0) {
    return { totalMinutes: 0, longestPathMinutes: 0 }
  }

  for (const node of graph.nodes) {
    const candidate = maxPathMinutesFrom(node.id, outgoing, nodesById, new Set())
    if (candidate > longestPathMinutes) {
      longestPathMinutes = candidate
    }
  }

  return { totalMinutes, longestPathMinutes }
}

export function calculateFrictionScore(
  graph: WorkflowGraph,
  frequency: FrequencyValue | undefined,
): FrictionScoreResult {
  const nodeCount = graph.nodes.length
  const uniqueSystemCount = countUniqueSystemCount(graph)
  const reworkLoopCount = detectReworkLoops(graph).length
  const windowSwitchNodeCount = graph.nodes.filter((node) => node.hasWindowSwitching).length
  const dataTransferNodeCount = graph.nodes.filter((node) => node.hasDataTransfer).length
  const judgmentNodeCount = graph.nodes.filter((node) => node.requiresJudgment).length
  const totalMinutes = sumNodeMinutes(graph)
  const timing = calculateWorkflowTiming(graph)

  const frequencyBonusMap: Record<FrequencyValue, number> = {
    daily: 8,
    weekly: 5,
    monthly: 3,
    irregular: 0,
  }

  const components: FrictionScoreComponents = {
    stepScore: Math.min(nodeCount * 4, 20),
    systemScore: Math.min(uniqueSystemCount * 8, 24),
    switchingScore: Math.min(windowSwitchNodeCount * 6, 18),
    transferScore: Math.min(dataTransferNodeCount * 7, 21),
    judgmentScore: Math.min(judgmentNodeCount * 5, 15),
    timeScore: Math.min(Math.round(totalMinutes / 3), 20),
    frequencyBonus: frequency ? frequencyBonusMap[frequency] : 0,
    reworkScore: Math.min(reworkLoopCount * 8, 16),
  }

  const score = Math.min(
    Math.round(
      components.stepScore +
        components.systemScore +
        components.switchingScore +
        components.transferScore +
        components.judgmentScore +
        components.timeScore +
        components.frequencyBonus +
        components.reworkScore,
    ),
    100,
  )

  return {
    score,
    components,
    formula:
      'min(nodeCount * 4, 20) + min(uniqueSystems * 8, 24) + min(windowSwitchNodes * 6, 18) + min(dataTransferNodes * 7, 21) + min(judgmentNodes * 5, 15) + min(totalNodeMinutes / 3, 20) + frequencyBonus + min(reworkLoops * 8, 16)',
    detail: {
      nodeCount,
      uniqueSystemCount,
      windowSwitchNodeCount,
      dataTransferNodeCount,
      judgmentNodeCount,
      totalMinutes: timing.totalMinutes,
      frequency,
      reworkLoopCount,
    },
  }
}

function escapeMermaidText(value: string): string {
  return value.replace(/"/g, '&quot;').replace(/\n/g, '\\n').replace(/\r/g, '').trim()
}

export function generateWorkflowGraphMermaid(graph: WorkflowGraph): string {
  const nodeIdMap = new Map<string, string>()
  const lines = ['flowchart TD']

  graph.nodes.forEach((node, index) => {
    const safeId = `n${index}`
    nodeIdMap.set(node.id, safeId)

    lines.push(`  ${safeId}["${escapeMermaidText(node.title)}"]`)
  })

  for (const edge of graph.edges) {
    const fromNode = nodeIdMap.get(edge.from)
    const toNode = nodeIdMap.get(edge.to)
    if (!fromNode || !toNode) {
      continue
    }

    if (edge.label) {
      lines.push(`  ${fromNode} -->|${escapeMermaidText(edge.label)}| ${toNode}`)
      continue
    }

    lines.push(`  ${fromNode} --> ${toNode}`)
  }

  return lines.join('\n')
}

export function validateVisualWorkflowGraph(graph: WorkflowGraph): VisualWorkflowGraphValidationResult {
  if (!isWorkflowGraph(graph)) {
    return {
      ok: false,
      error: {
        code: 'ISOLATED_NODE',
        message: 'invalid workflow graph',
        nodeId: '',
      },
    }
  }

  const outgoingEdges = new Map<string, WorkflowEdge[]>()
  const incomingCount = new Map<string, number>()

  for (const node of graph.nodes) {
    outgoingEdges.set(node.id, [])
    incomingCount.set(node.id, 0)
  }

  for (const edge of graph.edges) {
    const fromBucket = outgoingEdges.get(edge.from)
    if (fromBucket) {
      fromBucket.push(edge)
    }

    const toCount = incomingCount.get(edge.to) ?? 0
    incomingCount.set(edge.to, toCount + 1)
  }

  for (const node of graph.nodes) {
    const outgoing = outgoingEdges.get(node.id) ?? []
    const hasIncoming = (incomingCount.get(node.id) ?? 0) > 0
    const hasOutgoing = outgoing.length > 0

    if (!hasIncoming && !hasOutgoing) {
      return {
        ok: false,
        error: {
          code: 'ISOLATED_NODE',
          message: 'node is isolated',
          nodeId: node.id,
        },
      }
    }

    if (node.type === 'decision') {
      const missingLabel = outgoing.find((edge) => !edge.label || edge.label.trim().length === 0)
      if (missingLabel) {
        return {
          ok: false,
          error: {
            code: 'DECISION_EDGE_MISSING_LABEL',
            message: 'decision outgoing edge must have label',
            nodeId: node.id,
          },
        }
      }
    }
  }

  return { ok: true }
}

export function serializeWorkflowGraph(graph: WorkflowGraph): WorkflowGraphStorageRecord {
  assertWorkflowGraph(graph, 'Invalid WorkflowGraph for storage')

  return {
    nodes: JSON.stringify(graph.nodes),
    edges: JSON.stringify(graph.edges),
    layout: JSON.stringify(graph.layout),
  }
}

function parseJson(raw: string | null): unknown {
  if (typeof raw !== 'string') {
    return undefined
  }

  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

export function deserializeWorkflowGraph(row: WorkflowGraphStorageRow): WorkflowGraph | undefined {
  if (!row) {
    return undefined
  }

  const nodes = parseJson(row.nodes)
  const edges = parseJson(row.edges)
  const layout = parseJson(row.layout)

  if (nodes === undefined || edges === undefined || layout === undefined) {
    return undefined
  }

  const candidate = {
    nodes,
    edges,
    layout,
  }

  return isWorkflowGraph(candidate) ? candidate : undefined
}

export {
  WorkflowGraph,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeType,
}
export {
  parseWorkflowOutline,
  type OutlineParseError,
  type OutlineParseErrorCode,
  type ParseWorkflowOutlineFailure,
  type ParseWorkflowOutlineResult,
  type ParseWorkflowOutlineSuccess,
} from './outline-parser'
