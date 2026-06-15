import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))
const baseUrl = 'http://127.0.0.1:8787'

import RevisionSuggestionPanel from './RevisionSuggestionPanel.vue'

describe('RevisionSuggestionPanel', () => {
  it('loads initial revision suggestions', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        caseId: 'case-001',
        items: [
          {
            id: 's1',
            source: '主管',
            content: '補強風險控管',
            status: 'pending',
            note: '',
          },
        ],
      }),
    })
    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: baseUrl,
      },
    })
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:8787/api/cases/case-001/revision-suggestions')
    expect(wrapper.text()).toContain('修正建議列表')
    expect(wrapper.text()).toContain('補強風險控管')
  })

  it('adds a revision suggestion and renders it in the list', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          caseId: 'case-001',
          items: [],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          revisionSuggestion: {
            id: 's2',
            source: '法規',
            content: '補上法規依據',
            status: 'pending',
          },
        }),
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: baseUrl,
      },
    })

    await flushPromises()
    await wrapper.find('#revision-source').setValue('法規')
    await wrapper.find('#revision-content').setValue('補上法規依據')
    await wrapper.find('#revision-note').setValue('補強法規比對')
    await wrapper.findAll('button').find((button) => button.text() === '新增修正建議')!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledWith(
      `${baseUrl}/api/cases/case-001/revision-suggestions`,
      expect.objectContaining({ method: 'POST' }),
    )
    expect(wrapper.text()).toContain('法規')
    expect(wrapper.text()).toContain('補上法規依據')
  })

  it('updates status and saves note', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          caseId: 'case-001',
          items: [
            {
              id: 's3',
              source: 'AI',
              content: '修正節點順序',
              status: 'pending',
              note: '',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          suggestion: {
            id: 's3',
            source: 'AI',
            content: '修正節點順序',
            status: 'accepted',
            note: '',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          revisionSuggestion: {
            id: 's3',
            source: 'AI',
            content: '修正節點順序',
            status: 'accepted',
            note: '確認流程無誤',
          },
        }),
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: baseUrl,
      },
    })

    await flushPromises()
    const row = wrapper.find('[data-suggestion-id="s3"]')
    const acceptedInput = row.get('[data-testid="revision-status-s3-accepted"]')
    ;(acceptedInput.element as HTMLInputElement).checked = true
    await acceptedInput.trigger('change')
    await flushPromises()

    await row.find(`#revision-note-s3`).setValue('確認流程無誤')
    await row.find('button').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${baseUrl}/api/cases/case-001/revision-suggestions/s3`,
      expect.objectContaining({ method: 'PATCH' }),
    )
    expect(wrapper.text()).toContain('確認流程無誤')
  })

  it('shows error when initial suggestions load fails', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: { message: '無法取得修正建議' } }),
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-500',
        apiBaseUrl: baseUrl,
      },
    })

    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[role=\"alert\"]').text()).toContain('載入修正建議失敗（500）')
  })

  it('blocks add suggestion when source or content is missing', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        caseId: 'case-001',
        items: [],
      }),
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: baseUrl,
      },
    })

    await flushPromises()
    await wrapper.find('#revision-source').setValue('')
    await wrapper.find('#revision-content').setValue('')
    await wrapper.findAll('button').find((button) => button.text() === '新增修正建議')!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('請輸入修正建議來源與內容')
  })

  it('shows error when updating status fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          caseId: 'case-001',
          items: [
            {
              id: 's4',
              source: '稽核',
              content: '補上流程分派',
              status: 'pending',
              note: '',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({ error: { message: '不允許變更此狀態' } }),
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(RevisionSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: baseUrl,
      },
    })

    await flushPromises()
    const row = wrapper.find('[data-suggestion-id="s4"]')
    const rejectedInput = row.get('[data-testid="revision-status-s4-rejected"]')
    ;(rejectedInput.element as HTMLInputElement).checked = true
    await rejectedInput.trigger('change')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[role=\"alert\"]').text()).toContain('不允許變更此狀態')
  })
})
