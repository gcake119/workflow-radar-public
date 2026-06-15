import { describe, expect, it } from 'vitest'
import {
  assertWorkflowGraph,
  deserializeWorkflowGraph,
  isWorkflowGraph,
  calculateFrictionScore,
  calculateWorkflowTiming,
  detectReworkLoops,
  generateWorkflowGraphMermaid,
  serializeWorkflowGraph,
  summarizeCasePainFlags,
  validateVisualWorkflowGraph,
} from './index'
import type { WorkflowGraph } from '../../../packages/shared/src/types'

const asWorkflowGraph = (value: unknown): WorkflowGraph => value as WorkflowGraph

const baseGraph = {
  nodes: [
    {
      id: 'start-1',
      type: 'start',
      title: '開始',
      systems: ['CRM'],
      hasWindowSwitching: false,
      hasDataTransfer: false,
      requiresJudgment: false,
    },
    {
      id: 'task-1',
      type: 'task',
      title: '填寫單據',
      systems: ['ERP', '表單'],
      hasWindowSwitching: true,
      hasDataTransfer: true,
      requiresJudgment: false,
    },
  ],
  edges: [
    {
      id: 'e1',
      from: 'start-1',
      to: 'task-1',
      label: 'ok',
    },
  ],
  layout: {
    'start-1': { x: 0, y: 0 },
    'task-1': { x: 160, y: 0 },
  },
}

describe('workflow graph repository contract', () => {
  it('serializes and deserializes a valid graph', () => {
    const storage = serializeWorkflowGraph(asWorkflowGraph(baseGraph))

    expect(storage.nodes).toContain('start-1')
    expect(storage.edges).toContain('e1')

    const hydrated = deserializeWorkflowGraph(storage)
    expect(hydrated).toEqual(baseGraph)
    expect(isWorkflowGraph(hydrated)).toBe(true)
    expect(() => assertWorkflowGraph(hydrated)).not.toThrow()
  })

  it('rejects invalid JSON rows', () => {
    const broken = deserializeWorkflowGraph({
      nodes: '[',
      edges: '[]',
      layout: '{}',
    })

    expect(broken).toBeUndefined()
  })

  it('rejects graph with edges referencing missing nodes', () => {
    const invalid = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [{ id: 'e1', from: 'start-1', to: 'missing' }],
      layout: { 'start-1': { x: 0, y: 0 } },
    }

    expect(deserializeWorkflowGraph({
      nodes: JSON.stringify(invalid.nodes),
      edges: JSON.stringify(invalid.edges),
      layout: JSON.stringify(invalid.layout),
    })).toBeUndefined()
  })

  it('rejects row missing required node fields', () => {
    const invalid = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [],
      layout: { 'start-1': { x: 0, y: 0 } },
    }

    expect(
      deserializeWorkflowGraph({
        nodes: JSON.stringify(invalid.nodes),
        edges: JSON.stringify(invalid.edges),
        layout: JSON.stringify(invalid.layout),
      }),
    ).toBeUndefined()
  })
})

describe('type contract', () => {
  it('matches WorkflowGraph shape through type-safe construction', () => {
    const graph = {
      nodes: [
        {
          id: 'task-1',
          type: 'task',
          title: '任務',
          systems: ['系統'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: true,
        },
      ],
      edges: [
        {
          id: 'e1',
          from: 'task-1',
          to: 'task-1',
        },
      ],
      layout: { 'task-1': { x: 0, y: 0 } },
    }

    expect(isWorkflowGraph(graph)).toBe(true)
  })

  it('invalidates decision node with unlabeled outgoing edges', () => {
    const invalid = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'decision-1',
          type: 'decision',
          title: '是否核准？',
          systems: ['ERP'],
          hasWindowSwitching: true,
          hasDataTransfer: true,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '完成',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [
        { id: 'e1', from: 'start-1', to: 'decision-1' },
        { id: 'e2', from: 'decision-1', to: 'task-1' },
      ],
      layout: {
        'start-1': { x: 0, y: 0 },
        'decision-1': { x: 120, y: 0 },
        'task-1': { x: 240, y: 0 },
      },
    }

    const result = validateVisualWorkflowGraph(asWorkflowGraph(invalid))
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'DECISION_EDGE_MISSING_LABEL',
        message: 'decision outgoing edge must have label',
        nodeId: 'decision-1',
      },
    })
  })

  it('invalidates isolated nodes in visual workflow graph', () => {
    const invalid = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '被孤立節點',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [{ id: 'e1', from: 'start-1', to: 'start-1' }],
      layout: {
        'start-1': { x: 0, y: 0 },
        'task-1': { x: 120, y: 0 },
      },
    }

    const result = validateVisualWorkflowGraph(asWorkflowGraph(invalid))
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'ISOLATED_NODE',
        message: 'node is isolated',
        nodeId: 'task-1',
      },
    })
  })

  it('validates visual workflow graph constraints for clean graph', () => {
    const valid = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'decision-1',
          type: 'decision',
          title: '是否核准？',
          systems: ['ERP'],
          hasWindowSwitching: true,
          hasDataTransfer: true,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '完成',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [
        { id: 'e1', from: 'start-1', to: 'decision-1', label: 'start' },
        { id: 'e2', from: 'decision-1', to: 'task-1', label: '是' },
      ],
      layout: {
        'start-1': { x: 0, y: 0 },
        'decision-1': { x: 120, y: 0 },
        'task-1': { x: 240, y: 0 },
      },
    }

    expect(validateVisualWorkflowGraph(asWorkflowGraph(valid))).toEqual({ ok: true })
  })
})

describe('rework loop detection', () => {
  it('detects one rework loop', () => {
    const graphWithCycle = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'decision-1',
          type: 'decision',
          title: '檢查收據是否完整？',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '通知員工補件',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-2',
          type: 'task',
          title: '員工重新上傳',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [
        { id: 'e1', from: 'start-1', to: 'decision-1', label: 'start' },
        { id: 'e2', from: 'decision-1', to: 'task-1', label: '否' },
        { id: 'e3', from: 'task-1', to: 'task-2' },
        { id: 'e4', from: 'task-2', to: 'decision-1' },
      ],
      layout: {
        'start-1': { x: 0, y: 0 },
        'decision-1': { x: 120, y: 0 },
        'task-1': { x: 240, y: 0 },
        'task-2': { x: 360, y: 0 },
      },
    }

    const loops = detectReworkLoops(asWorkflowGraph(graphWithCycle))

    expect(loops).toEqual([
      ['檢查收據是否完整？', '通知員工補件', '員工重新上傳'],
    ])
  })

  it('returns empty list when graph has no cycle', () => {
    const noCycle = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '填寫單據',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [{ id: 'e1', from: 'start-1', to: 'task-1', label: 'ok' }],
      layout: {
        'start-1': { x: 0, y: 0 },
        'task-1': { x: 120, y: 0 },
      },
    }

    expect(detectReworkLoops(asWorkflowGraph(noCycle))).toEqual([])
  })
})

describe('mermaid export', () => {
  it('generates flowchart TD with labeled decision edges', () => {
    const graph = {
      nodes: [
        {
          id: 'start-1',
          type: 'start',
          title: '開始',
          systems: ['CRM'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'decision-1',
          type: 'decision',
          title: '檢查收據是否完整？',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-1',
          type: 'task',
          title: '補件確認',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'task-2',
          type: 'task',
          title: '結案',
          systems: ['ERP'],
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [
        { id: 'e1', from: 'start-1', to: 'decision-1', label: 'start' },
        { id: 'e2', from: 'decision-1', to: 'task-1', label: '否' },
        { id: 'e3', from: 'decision-1', to: 'task-2', label: '是' },
      ],
      layout: {
        'start-1': { x: 0, y: 0 },
        'decision-1': { x: 120, y: 0 },
        'task-1': { x: 240, y: -80 },
        'task-2': { x: 240, y: 80 },
      },
    }

    const mermaid = generateWorkflowGraphMermaid(asWorkflowGraph(graph))

    expect(mermaid).toContain('flowchart TD')
    expect(mermaid).toContain('-->|是|')
    expect(mermaid).toContain('-->|否|')

    expect(mermaid).toMatchSnapshot()
  })
})

describe('friction score', () => {
  it('calculates components from example data', () => {
    const graph = {
      nodes: [
        {
          id: 'start',
          type: 'start',
          title: '接收報帳資料',
          systems: ['ERP'],
          estimatedMinutes: 12,
          hasWindowSwitching: false,
          hasDataTransfer: true,
          requiresJudgment: false,
          painFlags: {
            duplicate: false,
            rework: false,
            missingInput: false,
          },
        },
        {
          id: 'decision',
          type: 'decision',
          title: '核准？',
          systems: ['會計系統', 'OCR'],
          estimatedMinutes: 8,
          hasWindowSwitching: true,
          hasDataTransfer: true,
          requiresJudgment: false,
          painFlags: {
            duplicate: false,
            rework: false,
            missingInput: false,
          },
        },
        {
          id: 'task-1',
          type: 'task',
          title: '查詢歷史單據',
          systems: ['ERP'],
          estimatedMinutes: 6,
          hasWindowSwitching: true,
          hasDataTransfer: false,
          requiresJudgment: true,
          painFlags: {
            duplicate: false,
            rework: false,
            missingInput: false,
          },
        },
        {
          id: 'task-2',
          type: 'task',
          title: '輸入結案註記',
          systems: ['Spreadsheet'],
          estimatedMinutes: 9,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: true,
          painFlags: {
            duplicate: false,
            rework: false,
            missingInput: false,
          },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', to: 'decision', label: 'start' },
        { id: 'e2', from: 'decision', to: 'task-1', label: '是' },
      ],
      layout: {
        start: { x: 0, y: 0 },
        decision: { x: 120, y: 0 },
        'task-1': { x: 240, y: 0 },
        'task-2': { x: 360, y: 0 },
      },
    }

    const result = calculateFrictionScore(asWorkflowGraph(graph), 'monthly')

    expect(result.score).toBe(91)
    expect(result.components).toEqual({
      stepScore: 16,
      systemScore: 24,
      switchingScore: 12,
      transferScore: 14,
      judgmentScore: 10,
      timeScore: 12,
      frequencyBonus: 3,
      reworkScore: 0,
    })
  })

  it('shows pain point summary without affecting score', () => {
    const graph = {
      nodes: [
        {
          id: 'start',
          type: 'start',
          title: '接收資料',
          systems: ['ERP'],
          estimatedMinutes: 8,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
          painFlags: {
            duplicate: true,
            rework: false,
            missingInput: false,
          },
        },
        {
          id: 'task',
          type: 'task',
          title: '補件',
          systems: ['ERP'],
          estimatedMinutes: 8,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: true,
          painFlags: {
            duplicate: false,
            rework: true,
            missingInput: true,
          },
        },
      ],
      edges: [{ id: 'e1', from: 'start', to: 'task' }],
      layout: { start: { x: 0, y: 0 }, task: { x: 120, y: 0 } },
    }

    const score = calculateFrictionScore(asWorkflowGraph(graph), undefined)
    const summary = summarizeCasePainFlags(asWorkflowGraph(graph))

    expect(score.components.reworkScore).toBe(0)
    expect(summary).toEqual({
      duplicateNodes: ['接收資料'],
      reworkNodes: ['補件'],
      missingInputNodes: ['補件'],
    })
  })
})

describe('workflow timing', () => {
  it('calculates total and longest path duration for graph with cycle', () => {
    const graph = {
      nodes: [
        {
          id: 'a',
          type: 'start',
          title: 'A',
          systems: [],
          estimatedMinutes: 10,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'b',
          type: 'task',
          title: 'B',
          systems: [],
          estimatedMinutes: 6,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
        {
          id: 'c',
          type: 'task',
          title: 'C',
          systems: [],
          estimatedMinutes: 5,
          hasWindowSwitching: false,
          hasDataTransfer: false,
          requiresJudgment: false,
        },
      ],
      edges: [
        { id: 'e1', from: 'a', to: 'b' },
        { id: 'e2', from: 'b', to: 'c', label: 'yes' },
        { id: 'e3', from: 'c', to: 'b', label: 'retry' },
      ],
      layout: { a: { x: 0, y: 0 }, b: { x: 120, y: 0 }, c: { x: 240, y: 0 } },
    }

    const timing = calculateWorkflowTiming(asWorkflowGraph(graph))

    expect(timing.totalMinutes).toBe(21)
    expect(timing.longestPathMinutes).toBe(21)
  })
})
