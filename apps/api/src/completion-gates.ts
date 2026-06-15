import type { WorkflowCase } from '../../../packages/shared/src/types'
import { isWorkflowGraph } from '@workflow-radar/workflow-core'

export interface CaseCompletionGate {
  mode: 'training' | 'interview'
  isSatisfied: boolean
  missingRequirements: string[]
}

function trimOrEmpty(value?: string): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function getTrainingCaseCompletionGate(caseRecord: WorkflowCase): CaseCompletionGate {
  const missingRequirements: string[] = []

  if (trimOrEmpty(caseRecord.industry) === '') {
    missingRequirements.push('industry')
  }

  if (trimOrEmpty(caseRecord.role) === '') {
    missingRequirements.push('role')
  }

  if (!caseRecord.frequency) {
    missingRequirements.push('frequency')
  }

  if (!caseRecord.workflowGraph || caseRecord.workflowGraph.nodes.length === 0 || !isWorkflowGraph(caseRecord.workflowGraph)) {
    missingRequirements.push('workflowGraph')
  }

  return {
    mode: 'training',
    isSatisfied: missingRequirements.length === 0,
    missingRequirements,
  }
}

export function getInterviewDraftCompletionGate(caseRecord: WorkflowCase): CaseCompletionGate {
  const missingRequirements: string[] = []

  if (trimOrEmpty(caseRecord.title) === '') {
    missingRequirements.push('title')
  }

  if (trimOrEmpty(caseRecord.interviewNotes) === '') {
    missingRequirements.push('interviewNotes')
  }

  return {
    mode: 'interview',
    isSatisfied: missingRequirements.length === 0,
    missingRequirements,
  }
}

export function getCaseCompletionGates(caseRecord: WorkflowCase): {
  training: CaseCompletionGate
  interview: CaseCompletionGate
} {
  return {
    training: getTrainingCaseCompletionGate(caseRecord),
    interview: getInterviewDraftCompletionGate(caseRecord),
  }
}
