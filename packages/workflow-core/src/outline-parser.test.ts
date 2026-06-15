import { describe, expect, it } from 'vitest'
import { parseWorkflowOutline } from './outline-parser'

function expectNode(graph: ReturnType<typeof parseWorkflowOutline> & { ok: true }, title: string) {
  const found = graph.workflowGraph.nodes.find((node) => node.title === title)
  expect(found).toBeDefined()
  return found!
}

describe('workflow outline parser', () => {
  it('parses short branch outline', () => {
    const outline = `開始：收到報帳資料
檢查收據是否完整？
是：填入報帳系統
否：填寫申訴單
結束：完成報帳草稿`

    const result = parseWorkflowOutline(outline)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.workflowGraph.nodes).toHaveLength(5)
    expect(result.workflowGraph.edges).toHaveLength(4)
    expect(expectNode(result, '收到報帳資料').type).toBe('start')
    expect(expectNode(result, '檢查收據是否完整？').type).toBe('decision')
    expect(expectNode(result, '填入報帳系統').type).toBe('task')

    const decision = expectNode(result, '檢查收據是否完整？')
    const yesNode = expectNode(result, '填入報帳系統')
    const noNode = expectNode(result, '填寫申訴單')

    expect(result.workflowGraph.edges).toEqual(
      expect.arrayContaining([
        { id: expect.any(String), from: expectNode(result, '收到報帳資料').id, to: decision.id },
        { id: expect.any(String), from: decision.id, to: yesNode.id, label: '是' },
        { id: expect.any(String), from: decision.id, to: noNode.id, label: '否' },
        {
          id: expect.any(String),
          from: expectNode(result, '填寫申訴單').id,
          to: expectNode(result, '完成報帳草稿').id,
        },
      ]),
    )
  })

  it('parses long branch outline with reconnect syntax', () => {
    const outline = `開始：收到報帳資料
檢查收據是否完整？
  是：填入報帳系統
  否：
    通知員工補件
    接回：檢查收據是否完整？`

    const result = parseWorkflowOutline(outline)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const start = expectNode(result, '收到報帳資料')
    const decision = expectNode(result, '檢查收據是否完整？')
    const yesNode = expectNode(result, '填入報帳系統')
    const noNode = expectNode(result, '通知員工補件')

    expect(
      result.workflowGraph.edges.find(
        (edge) => edge.from === decision.id && edge.to === yesNode.id && edge.label === '是',
      ),
    ).toBeDefined()
    expect(
      result.workflowGraph.edges.find(
        (edge) => edge.from === decision.id && edge.to === noNode.id && edge.label === '否',
      ),
    ).toBeDefined()
    expect(
      result.workflowGraph.edges.find(
        (edge) => edge.from === noNode.id && edge.to === decision.id && edge.label === undefined,
      ),
    ).toBeDefined()
    expect(result.workflowGraph.edges.some((edge) => edge.from === start.id)).toBe(true)
  })

it('parses arrow branch aliases', () => {
    const outline = `開始：建立案件
判斷是否需會簽？
是 -> 提交會簽
否 -> 直接立案
結束：完成`

    const result = parseWorkflowOutline(outline)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const decision = expectNode(result, '判斷是否需會簽？')
    const submit = expectNode(result, '提交會簽')
    const direct = expectNode(result, '直接立案')

    expect(
      result.workflowGraph.edges.find(
        (edge) => edge.from === decision.id && edge.to === submit.id && edge.label === '是',
      ),
    ).toBeDefined()
    expect(
      result.workflowGraph.edges.find(
        (edge) => edge.from === decision.id && edge.to === direct.id && edge.label === '否',
      ),
    ).toBeDefined()
  })

  it('returns RECONNECT_TARGET_NOT_FOUND for unknown reconnect target', () => {
    const outline = `開始：A
任務1
接回：不存在的任務`

    const result = parseWorkflowOutline(outline)

    expect(result.ok).toBe(false)
    if (result.ok) return

    expect(result.error.code).toBe('RECONNECT_TARGET_NOT_FOUND')
    expect(result.error.line).toBe(3)
    expect(result.error.message).toBe('target not found: 不存在的任務')
  })

  it('returns DUPLICATE_NODE_TITLE when reconnect target is ambiguous', () => {
    const outline = `開始：A
決定？
  是：共同節點
  否：
    共同節點
    接回：共同節點`

    const result = parseWorkflowOutline(outline)

    expect(result.ok).toBe(false)
    if (result.ok) return

    expect(result.error.code).toBe('DUPLICATE_NODE_TITLE')
    expect(result.error.line).toBe(6)
  })
})
