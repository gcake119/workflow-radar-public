export type LlmProviderType = 'ollama' | 'openai-compatible'

export interface LlmProviderConfig {
  provider: LlmProviderType
  baseUrl: string
  model: string
  apiKey?: string
}

export interface LlmProviderRequest {
  method: 'POST'
  url: string
  headers: Record<string, string>
  body: string
}

export interface LlmProviderAdapter {
  provider: LlmProviderType
  buildAnalyzeRequest(interviewNotes: string): LlmProviderRequest
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/$/, '')
}

function buildOllamaRequest(config: LlmProviderConfig, interviewNotes: string): LlmProviderRequest {
  const normalizedBaseUrl = normalizeBaseUrl(config.baseUrl)
  return {
    method: 'POST',
    url: `${normalizedBaseUrl}/api/chat`,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: 'system',
          content: '你是流程觀察分析助手。',
        },
        {
          role: 'user',
          content: interviewNotes,
        },
      ],
      stream: false,
    }),
  }
}

function buildOpenAICompatibleRequest(config: LlmProviderConfig, interviewNotes: string): LlmProviderRequest {
  const normalizedBaseUrl = normalizeBaseUrl(config.baseUrl)
  return {
    method: 'POST',
    url: `${normalizedBaseUrl}/v1/chat/completions`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey ?? ''}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        {
          role: 'system',
          content: '你是流程觀察分析助手。',
        },
        {
          role: 'user',
          content: interviewNotes,
        },
      ],
    }),
  }
}

export function getLlmProviderAdapter(config: LlmProviderConfig): LlmProviderAdapter {
  if (config.provider === 'ollama') {
    return {
      provider: 'ollama',
      buildAnalyzeRequest: (interviewNotes) => buildOllamaRequest(config, interviewNotes),
    }
  }

  if (config.provider === 'openai-compatible') {
    return {
      provider: 'openai-compatible',
      buildAnalyzeRequest: (interviewNotes) => buildOpenAICompatibleRequest(config, interviewNotes),
    }
  }

  throw new Error(`Unsupported provider: ${config.provider}`)
}
