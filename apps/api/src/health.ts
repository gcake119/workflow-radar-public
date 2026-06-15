export interface HealthPayloadContext {
  nodeEnv?: string
}

export function createHealthPayload(context: HealthPayloadContext = {}) {
  return {
    status: 'ok',
    checkedAt: new Date().toISOString(),
    environment: context.nodeEnv ?? 'development',
  }
}
