import { describe, expect, it } from 'vitest'
import { getLlmProviderAdapter } from './index'

describe('LLM provider adapters', () => {
  it('builds Ollama request payload from config', () => {
    const adapter = getLlmProviderAdapter({
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/',
      model: 'llama3',
    })

    const request = adapter.buildAnalyzeRequest('確認會簽流程與收件狀態是否一致')
    expect(adapter.provider).toBe('ollama')
    expect(request.url).toBe('http://127.0.0.1:11434/api/chat')
    expect(request.method).toBe('POST')
    expect(request.body).toContain('"model":"llama3"')
    expect(request.body).toContain('"stream":false')
    expect(request.body).toContain('確認會簽流程與收件狀態是否一致')
  })

  it('builds OpenAI-compatible request payload from config', () => {
    const adapter = getLlmProviderAdapter({
      provider: 'openai-compatible',
      baseUrl: 'https://api.example.com/',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-secret',
    })

    const request = adapter.buildAnalyzeRequest('記錄採購申請與核准節點')
    expect(adapter.provider).toBe('openai-compatible')
    expect(request.url).toBe('https://api.example.com/v1/chat/completions')
    expect(request.method).toBe('POST')
    expect(request.headers.Authorization).toBe('Bearer sk-test-secret')
    expect(request.body).toContain('"model":"gpt-4o-mini"')
    expect(request.body).toContain('記錄採購申請與核准節點')
  })
})
