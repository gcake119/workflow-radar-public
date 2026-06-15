import { describe, expect, it } from 'vitest'
import type { WorkflowCase } from '../../../packages/shared/src/types'
import {
  getInterviewDraftCompletionGate,
  getTrainingCaseCompletionGate,
} from './completion-gates'

function makeBaseCase(partial: Partial<WorkflowCase> = {}): WorkflowCase {
  return {
    id: 'case-id',
    mode: 'interview',
    status: 'draft',
    source: 'custom',
    title: '範例案例',
    interviewNotes: '初步訪談紀錄。',
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...partial,
  }
}

describe('completion gates', () => {
  it('requires training case manual fields and valid workflow graph', () => {
    const incompleteTrainingCase = makeBaseCase({
      mode: 'training',
      industry: '健保',
      role: '',
      frequency: undefined,
      workflowGraph: {
        nodes: [],
        edges: [],
        layout: {},
      },
    })

    const gate = getTrainingCaseCompletionGate(incompleteTrainingCase)

    expect(gate.isSatisfied).toBe(false)
    expect(gate.missingRequirements).toEqual(['role', 'frequency', 'workflowGraph'])
  })

  it('passes training case completion gate when required fields are filled and graph is valid', () => {
    const completeTrainingCase = makeBaseCase({
      mode: 'training',
      industry: '健保',
      role: '客服主管',
      frequency: 'weekly',
      workflowGraph: {
        nodes: [
          {
            id: 'n1',
            type: 'start',
            title: '開始',
            systems: ['系統'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
          {
            id: 'n2',
            type: 'end',
            title: '結束',
            systems: ['系統'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [
          {
            id: 'e1',
            from: 'n1',
            to: 'n2',
          },
        ],
        layout: {
          n1: { x: 0, y: 0 },
          n2: { x: 1, y: 0 },
        },
      },
    })

    const gate = getTrainingCaseCompletionGate(completeTrainingCase)

    expect(gate.isSatisfied).toBe(true)
    expect(gate.missingRequirements).toHaveLength(0)
  })

  it('validates graph references for training completion gate', () => {
    const trainingCaseWithInvalidGraph = makeBaseCase({
      mode: 'training',
      industry: '物流',
      role: 'PM',
      frequency: 'daily',
      workflowGraph: {
        nodes: [
          {
            id: 'a',
            type: 'start',
            title: '開始',
            systems: ['A'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [
          {
            id: 'bad-edge',
            from: 'a',
            to: 'b',
          },
        ],
        layout: {},
      },
    })

    const gate = getTrainingCaseCompletionGate(trainingCaseWithInvalidGraph)

    expect(gate.isSatisfied).toBe(false)
    expect(gate.missingRequirements).toEqual(['workflowGraph'])
  })

  it('interview draft gate passes with title and interview notes', () => {
    const interviewCase = makeBaseCase()
    const gate = getInterviewDraftCompletionGate(interviewCase)

    expect(gate.isSatisfied).toBe(true)
    expect(gate.missingRequirements).toHaveLength(0)
  })

  it('interview draft gate fails if interview notes missing', () => {
    const draftCase = makeBaseCase({ interviewNotes: '   ' })
    const gate = getInterviewDraftCompletionGate(draftCase)

    expect(gate.isSatisfied).toBe(false)
    expect(gate.missingRequirements).toEqual(['interviewNotes'])
  })
})
