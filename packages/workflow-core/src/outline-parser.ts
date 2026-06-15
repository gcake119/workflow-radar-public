import type { WorkflowEdge, WorkflowGraph, WorkflowNode, WorkflowNodeType } from '../../../packages/shared/src/types'

interface ParsedLine {
  indent: number
  text: string
  lineNumber: number
}

interface BranchState {
  indent: number
  parentId: string
  label: string
  used: boolean
}

export type OutlineParseErrorCode = 'INVALID_OUTLINE' | 'RECONNECT_TARGET_NOT_FOUND' | 'DUPLICATE_NODE_TITLE'

export interface OutlineParseError {
  code: OutlineParseErrorCode
  message: string
  line: number
}

export interface ParseWorkflowOutlineSuccess {
  ok: true
  workflowGraph: WorkflowGraph
}

export interface ParseWorkflowOutlineFailure {
  ok: false
  error: OutlineParseError
}

export type ParseWorkflowOutlineResult = ParseWorkflowOutlineSuccess | ParseWorkflowOutlineFailure

const BRANCH_LABEL_RE = /^(.*?)(?:：|:)\s*(.*)$/
const ARROW_BRANCH_RE = /^(.*?)\s*->\s*(.*)$/
const RECONNECT_RE = /^接回(?:：|:)\s*(.+)$/
const START_NODE_RE = /^開始(?:：|:)\s*(.+)$/
const END_NODE_RE = /^結束(?:：|:)\s*(.+)$/

function sanitizeInputLines(rawOutline: string): ParsedLine[] {
  return rawOutline
    .replace(/\r/g, '')
    .split('\n')
    .map((line, index) => {
      const matched = line.match(/^[ \t]*/)
      const indent = matched ? matched[0].replace(/\t/g, '  ').length : 0
      const text = line.trim()
      return {
        indent,
        text,
        lineNumber: index + 1,
      }
    })
    .filter((line) => line.text.length > 0)
}

function parseNodeLine(rawText: string): { type: WorkflowNodeType; title: string } | null {
  const text = rawText.trim()

  const startMatch = text.match(START_NODE_RE)
  if (startMatch) {
    return { type: 'start', title: startMatch[1].trim() }
  }

  const endMatch = text.match(END_NODE_RE)
  if (endMatch) {
    return { type: 'end', title: endMatch[1].trim() }
  }

  if (parseBranchLine(text)) {
    return null
  }

  if (text.length === 0 || text.startsWith('開始') || text.startsWith('結束')) {
    return null
  }

  return {
    type: text.endsWith('？') ? 'decision' : 'task',
    title: text,
  }
}

function parseBranchLine(rawText: string): { label: string; target: string } | null {
  const text = rawText.trim()
  const arrowMatch = text.match(ARROW_BRANCH_RE)
  if (arrowMatch && arrowMatch[1].trim().length > 0) {
    return {
      label: arrowMatch[1].trim(),
      target: arrowMatch[2].trim(),
    }
  }

  if (text.includes('：') || text.includes(':')) {
    const match = text.match(BRANCH_LABEL_RE)
    if (!match || match[1].trim().length === 0) {
      return null
    }

    return {
      label: match[1].trim(),
      target: match[2].trim(),
    }
  }

  return null
}

function parseReconnectLine(rawText: string): string | null {
  const text = rawText.trim()
  const match = text.match(RECONNECT_RE)
  return match && match[1].trim().length > 0 ? match[1].trim() : null
}

function makeNode(title: string, type: WorkflowNodeType, id: string): WorkflowNode {
  return {
    id,
    type,
    title,
    systems: [],
    hasWindowSwitching: false,
    hasDataTransfer: false,
    requiresJudgment: false,
  }
}

function parseNodeTypeFromText(text: string): WorkflowNodeType {
  if (text.endsWith('？')) {
    return 'decision'
  }
  if (text.startsWith('結束：')) {
    return 'end'
  }
  if (text.startsWith('開始：')) {
    return 'start'
  }
  return 'task'
}

function cloneGraph(graph: WorkflowGraph | undefined): {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  layout: Record<string, { x: number; y: number }>
} {
  if (!graph) {
    return {
      nodes: [],
      edges: [],
      layout: {},
    }
  }

  const layout: Record<string, { x: number; y: number }> = {}
  for (const [nodeId, point] of Object.entries(graph.layout)) {
    layout[nodeId] = { x: point.x, y: point.y }
  }

  return {
    nodes: graph.nodes.map((node) => ({ ...node })),
    edges: [],
    layout,
  }
}

function buildParserIdState(existingNodes: WorkflowNode[]): { nextId: number; usedIds: Set<string> } {
  const usedIds = new Set<string>()
  let nextId = 1

  for (const node of existingNodes) {
    usedIds.add(node.id)
    const matched = /^n(\d+)$/.exec(node.id)
    if (matched) {
      const value = Number.parseInt(matched[1], 10)
      if (Number.isFinite(value) && value >= nextId) {
        nextId = value + 1
      }
    }
  }

  return { nextId, usedIds }
}

function addNodeIndex(titleToIds: Map<string, string[]>, title: string, nodeId: string): void {
  const list = titleToIds.get(title) ?? []
  titleToIds.set(title, [...list, nodeId])
}

function resolveTitle(titleToIds: Map<string, string[]>, title: string, lineNumber: number): ParseWorkflowOutlineResult | string {
  const matches = titleToIds.get(title) ?? []

  if (matches.length === 0) {
    return {
      ok: false,
      error: {
        code: 'RECONNECT_TARGET_NOT_FOUND',
        message: `target not found: ${title}`,
        line: lineNumber,
      },
    }
  }

  if (matches.length > 1) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_NODE_TITLE',
        message: `duplicate title: ${title}`,
        line: lineNumber,
      },
    }
  }

  return matches[0]
}

function nextNodeIdFactory(start: number, usedIds: Set<string>): () => string {
  let counter = start

  return () => {
    let candidate = `n${counter}`
    while (usedIds.has(candidate)) {
      counter += 1
      candidate = `n${counter}`
    }
    usedIds.add(candidate)
    counter += 1
    return candidate
  }
}

function nextEdgeIdFactory(): () => string {
  let counter = 1
  return () => {
    const candidate = `e${counter}`
    counter += 1
    return candidate
  }
}

function buildNextLayoutY(layout: Record<string, { x: number; y: number }>): number {
  const points = Object.values(layout)
  if (points.length === 0) {
    return 0
  }
  return points.reduce((maxY, point) => Math.max(maxY, point.y), 0) + 120
}

export function parseWorkflowOutline(
  rawOutline: string,
  existingWorkflowGraph?: WorkflowGraph,
): ParseWorkflowOutlineResult {
  const lines = sanitizeInputLines(rawOutline)
  if (lines.length === 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_OUTLINE',
        message: 'outline is empty',
        line: 1,
      },
    }
  }

  const source = cloneGraph(existingWorkflowGraph)
  const nodeStack: Array<{ indent: number; nodeId: string }> = []
  const branchStack: BranchState[] = []
  const titleToNodeIds = new Map<string, string[]>()
  let lastBranchIndent: number | null = null
  let lastBranchSourceId: string | null = null

  for (const node of source.nodes) {
    addNodeIndex(titleToNodeIds, node.title, node.id)
  }

  const { nextId, usedIds } = buildParserIdState(source.nodes)
  const nextNodeId = nextNodeIdFactory(nextId, usedIds)
  const nextEdgeId = nextEdgeIdFactory()
  let nextLayoutY = buildNextLayoutY(source.layout)

  function addEdge(from: string | undefined, to: string, label?: string): void {
    if (!from) {
      return
    }

    source.edges.push({
      id: nextEdgeId(),
      from,
      to,
      ...(label ? { label } : {}),
    })
  }

  function addNode(line: ParsedLine, title: string, type: WorkflowNodeType): string {
    const id = nextNodeId()
    const node = makeNode(title, type, id)
    source.nodes.push(node)
    source.layout[id] = {
      x: line.indent * 80,
      y: nextLayoutY,
    }
    nextLayoutY += 120
    addNodeIndex(titleToNodeIds, node.title, id)
    return id
  }

  function parentForLine(line: ParsedLine): { nodeId?: string; label?: string } {
    const branch = branchStack[branchStack.length - 1]
    const nodeFrame = nodeStack[nodeStack.length - 1]

    if (branch && !branch.used && nodeFrame && line.indent > branch.indent) {
      return {
        nodeId: branch.parentId,
        label: branch.label,
      }
    }

    return nodeFrame ? { nodeId: nodeFrame.nodeId } : {}
  }

  for (const line of lines) {
    while (nodeStack.length > 0 && nodeStack[nodeStack.length - 1].indent > line.indent) {
      nodeStack.pop()
    }
    while (branchStack.length > 0 && branchStack[branchStack.length - 1].indent >= line.indent) {
      branchStack.pop()
    }

    const reconnectTargetTitle = parseReconnectLine(line.text)
    if (reconnectTargetTitle) {
      const sourceNode = nodeStack[nodeStack.length - 1]?.nodeId
      const targetResult = resolveTitle(titleToNodeIds, reconnectTargetTitle, line.lineNumber)

      if (typeof targetResult === 'object') {
        return targetResult
      }

      if (!sourceNode) {
        return {
          ok: false,
          error: {
            code: 'INVALID_OUTLINE',
            message: `reconnect line has no source node: ${line.text}`,
            line: line.lineNumber,
          },
        }
      }

      addEdge(sourceNode, targetResult)

      continue
    }

    const parsedNode = parseNodeLine(line.text)
    if (parsedNode) {
      const parent = parentForLine(line)
      const nodeId = addNode(line, parsedNode.title, parsedNode.type)
      addEdge(parent.nodeId, nodeId, parent.label)
      lastBranchIndent = null
      lastBranchSourceId = null

      const branch = branchStack[branchStack.length - 1]
      if (branch && !branch.used && line.indent > branch.indent) {
        branch.used = true
      }

      if (nodeStack.length > 0 && nodeStack[nodeStack.length - 1].indent === line.indent) {
        nodeStack[nodeStack.length - 1] = { indent: line.indent, nodeId }
      } else {
        nodeStack.push({ indent: line.indent, nodeId })
      }

      continue
    }

    const parsedBranch = parseBranchLine(line.text)
    if (parsedBranch) {
      const sourceNode: BranchState | { indent: number; nodeId: string } | undefined =
        lastBranchIndent === line.indent && lastBranchSourceId
          ? { indent: line.indent, nodeId: lastBranchSourceId }
          : nodeStack[nodeStack.length - 1]

      if (!sourceNode) {
        return {
          ok: false,
          error: {
            code: 'INVALID_OUTLINE',
            message: `branch line has no parent: ${line.text}`,
            line: line.lineNumber,
          },
        }
      }

      if (parsedBranch.target.length > 0) {
        const reconnectTitle = parseReconnectLine(parsedBranch.target)
        if (reconnectTitle) {
          const reconnectResult = resolveTitle(titleToNodeIds, reconnectTitle, line.lineNumber)
          if (typeof reconnectResult === 'string') {
            addEdge(sourceNode.nodeId, reconnectResult, parsedBranch.label)
            lastBranchIndent = line.indent
            lastBranchSourceId = sourceNode.nodeId
            continue
          }

          return reconnectResult
        }

        const targetNodeId = addNode(line, parsedBranch.target, parseNodeTypeFromText(parsedBranch.target))
        addEdge(sourceNode.nodeId, targetNodeId, parsedBranch.label)
        lastBranchIndent = line.indent
        lastBranchSourceId = sourceNode.nodeId
        if (nodeStack.length > 0 && nodeStack[nodeStack.length - 1].indent === line.indent) {
          nodeStack[nodeStack.length - 1] = { indent: line.indent, nodeId: targetNodeId }
        } else {
          nodeStack.push({ indent: line.indent, nodeId: targetNodeId })
        }
        continue
      }

      branchStack.push({
        indent: line.indent,
        parentId: sourceNode.nodeId,
        label: parsedBranch.label,
        used: false,
      })
      lastBranchIndent = line.indent
      lastBranchSourceId = sourceNode.nodeId
      continue
    }
  }

  const graph: WorkflowGraph = {
    nodes: source.nodes,
    edges: source.edges,
    layout: source.layout,
  }

  return {
    ok: true,
    workflowGraph: graph,
  }
}
