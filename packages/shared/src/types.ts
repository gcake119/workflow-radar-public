export type CaseMode = 'training' | 'interview'
export type CaseStatus = 'draft' | 'complete' | 'deleted'
export type WorkflowNodeType = 'start' | 'task' | 'decision' | 'end'

export interface WorkflowCase {
  id: string
  mode: CaseMode
  status: CaseStatus
  source: 'custom' | 'demo' | 'imported'
  title: string
  industry?: string
  role?: string
  frequency?: 'daily' | 'weekly' | 'monthly' | 'irregular'
  interviewNotes: string
  workflowOutline?: string
  workflowGraph?: WorkflowGraph
  tags: string[]
  category?: string
  deletedAt?: string
  createdAt: string
  updatedAt: string
}

export interface WorkflowGraph {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  layout: Record<string, { x: number; y: number }>
}

export interface WorkflowGraphStorageRecord {
  nodes: string
  edges: string
  layout: string
}

export interface WorkflowGraphStorageRow {
  nodes: string | null
  edges: string | null
  layout: string | null
}

export interface WorkflowNode {
  id: string
  type: WorkflowNodeType
  title: string
  description?: string
  systems: string[]
  estimatedMinutes?: number
  hasWindowSwitching: boolean
  hasDataTransfer: boolean
  requiresJudgment: boolean
  painFlags?: {
    duplicate: boolean
    rework: boolean
    missingInput: boolean
  }
}

export interface WorkflowEdge {
  id: string
  from: string
  to: string
  label?: string
}
