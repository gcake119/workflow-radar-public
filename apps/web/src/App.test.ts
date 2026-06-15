import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import App from './App.vue'

describe('App', () => {
  const makeRadarResponse = (scoreLocked: boolean) =>
    scoreLocked
      ? {
          scoreLocked: true,
          scoreAvailable: false,
          scoreExplanation: {
            summary: '訓練案例尚未滿足完成條件，Radar 分析已鎖定。',
            formula: '',
            componentBreakdown: {},
          },
          missingRequirements: ['frequency'],
        }
      : {
          scoreLocked: false,
          scoreAvailable: true,
          score: 91,
          scoreExplanation: {
            summary: '測試摘要',
            formula:
              'min(nodeCount * 4, 20) + min(uniqueSystems * 8, 24) + min(windowSwitchNodes * 6, 18) + min(dataTransferNodes * 7, 21) + min(judgmentNodes * 5, 15) + min(totalNodeMinutes / 3, 20) + frequencyBonus + min(reworkLoops * 8, 16)',
            componentBreakdown: {
              stepScore: 16,
              systemScore: 24,
              switchingScore: 12,
              transferScore: 14,
              judgmentScore: 10,
              timeScore: 12,
              frequencyBonus: 3,
              reworkScore: 0,
              totalNodeMinutes: 35,
            },
          },
          timings: {
            totalMinutes: 35,
            longestPathMinutes: 35,
          },
        }

  it('shows locked radar status when interview/training requirements are missing', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/cases/case-001/radar-analysis')) {
        return {
          ok: true,
          json: async () => makeRadarResponse(true),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.find('#case-id').setValue('case-001')
    await nextTick()
    await nextTick()

    await wrapper.findAll('button').find((button) => button.text() === '載入 Radar 分析')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('🔒')
    expect(wrapper.text()).toContain('frequency')
  })

  it('shows score explanation for complete training case', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/cases/complete-case/radar-analysis')) {
        return {
          ok: true,
          json: async () => makeRadarResponse(false),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.find('#case-id').setValue('complete-case')
    await nextTick()
    await wrapper.findAll('button').find((button) => button.text() === '載入 Radar 分析')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('Friction Score：91')
    expect(wrapper.text()).toContain('公式：min(nodeCount * 4, 20)')
    expect(wrapper.text()).toContain('totalNodeMinutes')
  })

  it('displays official score and llm suggested score after compare', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/cases/complete-case/radar-analysis')) {
        return {
          ok: true,
          json: async () => makeRadarResponse(false),
        } as Response
      }

      if (url.includes('/api/cases/complete-case/llm-compare') && options?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            llmCompare: {
              status: 'ready',
              provider: 'ollama',
              officialScore: 64,
              llmSuggestedScore: 91,
              scoreDiff: 27,
              analysis: '主要問題在於手動回報重複。',
            },
          }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.find('#case-id').setValue('complete-case')
    await nextTick()
    await wrapper.findAll('button').find((button) => button.text() === '載入 Radar 分析')!.trigger('click')
    await nextTick()

    await wrapper.findAll('button').find((button) => button.text() === '執行 LLM Compare')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('官方分數：64')
    expect(wrapper.text()).toContain('LLM 建議分數：91')
    expect(wrapper.text()).toContain('差距：27')
    expect(wrapper.text()).toContain('結構化摘要：主要問題在於手動回報重複。')
  })

  it('displays fallback values when LLM suggested score is missing', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/cases/missing-score-case/radar-analysis')) {
        return {
          ok: true,
          json: async () => makeRadarResponse(false),
        } as Response
      }

      if (url.includes('/api/cases/missing-score-case/llm-compare') && options?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            llmCompare: {
              status: 'ready',
              provider: 'ollama',
              officialScore: 64,
              scoreDiff: undefined,
              analysis: '流程描述完整，尚需補強風險控管。',
            },
          }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.find('#case-id').setValue('missing-score-case')
    await nextTick()
    await wrapper.findAll('button').find((button) => button.text() === '載入 Radar 分析')!.trigger('click')
    await nextTick()

    await wrapper.findAll('button').find((button) => button.text() === '執行 LLM Compare')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('官方分數：64')
    expect(wrapper.text()).toContain('LLM 建議分數：—')
    expect(wrapper.text()).not.toContain('差距：')
    expect(wrapper.text()).toContain('結構化摘要：流程描述完整，尚需補強風險控管。')
  })

  it('shows locked message when LLM Compare is triggered on incomplete case', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/cases/incomplete-case/radar-analysis')) {
        return {
          ok: true,
          json: async () => makeRadarResponse(false),
        } as Response
      }

      if (url.includes('/api/cases/incomplete-case/llm-compare') && options?.method === 'POST') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: { code: 'MANUAL_COMPLETION_REQUIRED', message: '請先將案例標為 complete 後，再執行 LLM Compare。' } }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.find('#case-id').setValue('incomplete-case')
    await nextTick()
    await wrapper.findAll('button').find((button) => button.text() === '載入 Radar 分析')!.trigger('click')
    await nextTick()

    await wrapper.findAll('button').find((button) => button.text() === '執行 LLM Compare')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('請先將案例標為 complete 後，再執行 LLM Compare。')
  })

  it('loads diagnostics and renders key system info', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/diagnostics')) {
        return {
          ok: true,
          json: async () => ({
            diagnostics: {
              sqlite: {
                root: '/Users/jane/.workflow-radar/data',
                databasePath: '/Users/jane/.workflow-radar/data/workflow-radar.db',
                exists: true,
              },
              backups: {
                root: '/Users/jane/.workflow-radar/backups',
                manual: {
                  latest: '2026-06-15T01_02_03_321Z',
                  count: 1,
                  path: '/Users/jane/.workflow-radar/backups/manual/2026-06-15T01_02_03_321Z',
                },
                scheduled: {
                  latest: '2026-06-15T01_03_04_111Z',
                  count: 2,
                  path: '/Users/jane/.workflow-radar/backups/scheduled/2026-06-15T01_03_04_111Z',
                },
              },
              llm: {
                provider: {
                  provider: 'ollama',
                  baseUrl: 'http://127.0.0.1:11434',
                  model: 'qwen2.5',
                },
                configured: true,
              },
            },
          }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.findAll('button').find((button) => button.text() === '載入診斷資訊')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('SQLite 狀態')
    expect(wrapper.text()).toContain('根目錄：/Users/jane/.workflow-radar/data')
    expect(wrapper.text()).toContain('manual：共 1 筆')
    expect(wrapper.text()).toContain('scheduled：共 2 筆')
    expect(wrapper.text()).toContain('供應商：ollama')
    expect(wrapper.text()).toContain('已設定：是')
  })

  it('shows diagnostics error when API returns error', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/diagnostics')) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: '診斷服務暫時不可用' } }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.findAll('button').find((button) => button.text() === '載入診斷資訊')!.trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('診斷服務暫時不可用')
  })

  it('loads settings and renders common systems and llm provider', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/api/settings/common-systems')) {
        return {
          ok: true,
          json: async () => ({ items: ['ERP', 'CRM'] }),
        } as Response
      }

      if (url.includes('/api/settings/llm-provider')) {
        return {
          ok: true,
          json: async () => ({
            config: {
              provider: 'ollama',
              baseUrl: 'http://127.0.0.1:11434',
              model: 'qwen2.5',
            },
          }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.findAll('button').find((button) => button.text() === '載入設定')!.trigger('click')
    await nextTick()
    await nextTick()

    expect(wrapper.text()).toContain('ERP')
    expect(wrapper.text()).toContain('CRM')
    const providerModelInput = wrapper.find('#llm-provider-model').element as HTMLInputElement
    expect(providerModelInput.value).toBe('qwen2.5')
    expect(wrapper.text()).toContain('常用系統')
  })

  it('saves llm config and runs manual backup from settings', async () => {
    const putCalls: { url: string; options: Record<string, unknown> }[] = []
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/settings/common-systems')) {
        return {
          ok: true,
          json: async () => ({ items: [] }),
        } as Response
      }

      if (url.includes('/api/settings/llm-provider')) {
        if (options?.method === 'PUT') {
          putCalls.push({ url, options: (options as Record<string, unknown>) })
          return {
            ok: true,
            json: async () => ({
              config: {
                provider: 'openai-compatible',
                baseUrl: 'http://127.0.0.1:11434/v1',
                model: 'gpt-4o-mini',
                apiKey: 'sk-test-key',
              },
            }),
          } as Response
        }

        return {
          ok: true,
          json: async () => ({
            config: {
              provider: 'ollama',
              baseUrl: 'http://127.0.0.1:11434',
              model: 'qwen2.5',
            },
          }),
        } as Response
      }

      if (url.includes('/api/backups/run')) {
        return {
          ok: true,
          json: async () => ({
            backup: {
              mode: 'manual',
              backupId: '2026-06-15T10_20_30_123Z',
              path: '/tmp/wfr/backups/manual/2026-06-15T10_20_30_123Z',
            },
          }),
        } as Response
      }

      return {
        ok: true,
        json: async () => ({ items: [] }),
      } as Response
    })

    global.fetch = vi.fn(fetchMock) as typeof fetch

    const wrapper = mount(App, {
      global: {
        stubs: {
          SystemSuggestionPanel: true,
          RevisionSuggestionPanel: true,
          WorkflowGraphEditor: true,
        },
      },
    })

    await wrapper.findAll('button').find((button) => button.text() === '載入設定')!.trigger('click')
    await nextTick()

    await wrapper.find('#llm-provider-select').setValue('openai-compatible')
    await wrapper.find('#llm-provider-base-url').setValue('http://127.0.0.1:11434/v1')
    await wrapper.find('#llm-provider-model').setValue('gpt-4o-mini')
    await wrapper.find('#llm-provider-api-key').setValue('sk-test-key')
    await wrapper.findAll('button').find((button) => button.text() === '儲存 LLM 設定')!.trigger('click')
    await nextTick()

    expect(putCalls[0]!.url).toContain('/api/settings/llm-provider')

    await wrapper.find('#run-manual-backup').trigger('click')
    await nextTick()

    expect(wrapper.text()).toContain('已建立 manual 備份：2026-06-15T10_20_30_123Z')
    expect(wrapper.text()).toContain('LLM 設定已儲存')
  })
})
