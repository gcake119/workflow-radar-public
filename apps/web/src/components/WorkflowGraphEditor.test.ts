import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import WorkflowGraphEditor from './WorkflowGraphEditor.vue'

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('WorkflowGraphEditor', () => {
  it('loads a workflow graph and allows manual add node/edge editing', async () => {
    const graphPayload = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '開始',
            systems: ['ERP'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [],
        layout: { start: { x: 10, y: 20 } },
      },
    }

    const persistedGraph = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '開始',
            systems: ['ERP'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
          {
            id: 'n1',
            type: 'task',
            title: '審核',
            systems: [],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: true,
          },
        ],
        edges: [
          {
            id: 'e1',
            from: 'start',
            to: 'n1',
            label: '同意',
          },
        ],
        layout: { start: { x: 10, y: 20 }, n1: { x: 120, y: 80 } },
      },
    }

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => graphPayload,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => persistedGraph,
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(WorkflowGraphEditor, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: 'http://127.0.0.1:8787',
      },
    })

    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:8787/api/cases/case-001/workflow-graph')
    expect(wrapper.text()).toContain('開始')

    await wrapper.find('#new-node-title').setValue('審核')
    await wrapper.find('#new-node-type').setValue('task')
    await wrapper.findAll('button').find((button) => button.text() === '新增節點')!.trigger('click')

    await wrapper.find('#new-edge-from').setValue('start')
    await wrapper.find('#new-edge-to').setValue('n1')
    await wrapper.find('#new-edge-label').setValue('同意')
    await wrapper.findAll('button').find((button) => button.text() === '新增連線')!.trigger('click')
    const layoutXInput = wrapper.find('#layout-x-n1')
    const layoutYInput = wrapper.find('#layout-y-n1')
    await layoutXInput.setValue('120')
    await layoutXInput.trigger('change')
    await layoutYInput.setValue('80')
    await layoutYInput.trigger('change')
    await nextTick()

    await wrapper.findAll('button').find((button) => button.text() === '儲存版面與連線')!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const savePayload = JSON.parse(fetchMock.mock.calls[1][1]!.body as string)
    expect(savePayload.workflowGraph.nodes).toHaveLength(2)
    expect(savePayload.workflowGraph.edges).toHaveLength(1)
    expect(savePayload.workflowGraph.edges[0]).toMatchObject({
      id: 'e1',
      from: 'start',
      to: 'n1',
      label: '同意',
    })
    expect(savePayload.workflowGraph.layout.start).toEqual({ x: 10, y: 20 })
    expect(savePayload.workflowGraph.layout.n1).toEqual({ x: 120, y: 80 })
  })

  it('updates node layout when dragged', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        workflowGraph: {
          nodes: [
            {
              id: 'start',
              type: 'start',
              title: '開始',
              systems: [],
              hasWindowSwitching: false,
              hasDataTransfer: false,
              requiresJudgment: false,
            },
          ],
          edges: [],
          layout: { start: { x: 0, y: 0 } },
        },
      }),
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(WorkflowGraphEditor, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: 'http://127.0.0.1:8787',
      },
    })

    await flushPromises()
    const nodeRow = wrapper.get('[data-node-id="start"]')

    await nodeRow.trigger('pointerdown', { button: 0, clientX: 100, clientY: 100 })
    await nextTick()
    const moveEvent = new Event('pointermove')
    Object.assign(moveEvent, { clientX: 160, clientY: 210 })
    window.dispatchEvent(moveEvent)
    await nextTick()
    const nodeRowElement = wrapper.get('[data-node-id="start"]').element as HTMLElement

    expect(nodeRowElement.style.left).toBe('60px')
    expect(nodeRowElement.style.top).toBe('110px')
  })

  it('keeps current graph until outline parse is confirmed', async () => {
    const graphPayload = {
      workflowGraph: {
        nodes: [
          {
            id: 'start',
            type: 'start',
            title: '開始',
            systems: ['ERP'],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [],
        layout: { start: { x: 0, y: 0 } },
      },
    }

    const parsePayload = {
      workflowGraph: {
        nodes: [
          {
            id: 's',
            type: 'start',
            title: 'A',
            systems: [],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
          {
            id: 't',
            type: 'task',
            title: 'B',
            systems: [],
            hasWindowSwitching: false,
            hasDataTransfer: false,
            requiresJudgment: false,
          },
        ],
        edges: [{ id: 'e1', from: 's', to: 't' }],
        layout: {
          s: { x: 0, y: 0 },
          t: { x: 120, y: 0 },
        },
      },
    }

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => graphPayload,
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => parsePayload,
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(WorkflowGraphEditor, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: 'http://127.0.0.1:8787',
      },
    })

    await flushPromises()
    expect(wrapper.text()).toContain('開始')
    expect(wrapper.text()).not.toContain('A')

    await wrapper.find('#outline-text').setValue('開始：A')
    await wrapper.findAll('button').find((button) => button.text() === '解析大綱')!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="parsed-graph-summary"]').text()).toContain('2 節點')
    expect(wrapper.text()).toContain('開始')
    expect(wrapper.text()).not.toContain('A')

    await wrapper.findAll('button').find((button) => button.text() === '確認覆蓋流程圖')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('A')
    expect(wrapper.text()).toContain('B')
  })
})
