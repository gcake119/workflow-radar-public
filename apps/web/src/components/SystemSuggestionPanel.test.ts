import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import SystemSuggestionPanel from './SystemSuggestionPanel.vue'

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('SystemSuggestionPanel', () => {
  it('loads initial suggestions and supports query filtering', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ caseId: 'case-001', items: ['ERP', 'CRM', 'AI Platform'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ caseId: 'case-001', items: ['ERP'] }),
      })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(SystemSuggestionPanel, {
      props: {
        caseId: 'case-001',
        apiBaseUrl: 'http://127.0.0.1:8787',
      },
    })

    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8787/api/cases/case-001/system-suggestions',
    )
    expect(wrapper.find('[data-testid="suggestion-item"]').text()).toContain('ERP')

    await wrapper.find('input').setValue('erp')
    await nextTick()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8787/api/cases/case-001/system-suggestions?q=erp',
    )
    expect(wrapper.text()).toContain('ERP')
    expect(wrapper.text()).not.toContain('CRM')
  })
})
