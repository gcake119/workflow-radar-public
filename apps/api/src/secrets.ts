import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { ensureDataRoot } from './data-root'

const ALGORITHM = 'aes-256-gcm'
const SECRET_FILE_VERSION = 1

interface SecretEnvelope {
  iv: string
  tag: string
  data: string
}

interface SecretsFile {
  version: number
  items: Record<string, SecretEnvelope>
}

function resolveSecretsKey(): Buffer | null {
  const rawKey = process.env.SECRETS_KEY?.trim()
  if (!rawKey) {
    return null
  }

  return createHash('sha256').update(rawKey).digest()
}

function requireSecretsKey(): Buffer {
  const key = resolveSecretsKey()
  if (!key) {
    throw new Error('SECRETS_KEY_REQUIRED')
  }

  return key
}

function isSecretsFile(data: unknown): data is SecretsFile {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false
  }

  if (typeof (data as SecretsFile).version !== 'number') {
    return false
  }

  const items = (data as SecretsFile).items
  if (!items || typeof items !== 'object' || Array.isArray(items)) {
    return false
  }

  return true
}

function parseSecretEnvelope(value: unknown): SecretEnvelope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const envelope = value as SecretEnvelope
  if (typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' || typeof envelope.data !== 'string') {
    return null
  }

  return envelope
}

async function readSecretsFile(dataRoot?: string): Promise<Record<string, SecretEnvelope>> {
  const paths = ensureDataRoot(dataRoot)
  if (!existsSync(paths.secretsPath)) {
    return {}
  }

  try {
    const raw = await readFile(paths.secretsPath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!isSecretsFile(parsed)) {
      return {}
    }

    return parsed.items
  } catch {
    return {}
  }
}

async function writeSecretsFile(dataRoot: string | undefined, items: Record<string, SecretEnvelope>): Promise<void> {
  const paths = ensureDataRoot(dataRoot)
  const payload: SecretsFile = { version: SECRET_FILE_VERSION, items }
  await writeFile(paths.secretsPath, JSON.stringify(payload), 'utf8')
}

function encryptSecret(plain: string, key: Buffer): SecretEnvelope {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  }
}

function decryptSecret(encrypted: SecretEnvelope, key: Buffer): string | null {
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(encrypted.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encrypted.data, 'base64')),
      decipher.final(),
    ]).toString('utf8')
    return decrypted
  } catch {
    return null
  }
}

export async function getSecretValue(id: string, dataRoot?: string): Promise<string | null> {
  const key = resolveSecretsKey()
  if (!key) {
    return null
  }

  const items = await readSecretsFile(dataRoot)
  const envelope = parseSecretEnvelope(items[id])
  if (!envelope) {
    return null
  }

  return decryptSecret(envelope, key)
}

export async function setSecretValue(id: string, value: string, dataRoot?: string): Promise<void> {
  const key = requireSecretsKey()
  const items = await readSecretsFile(dataRoot)

  items[id] = encryptSecret(value, key)
  await writeSecretsFile(dataRoot, items)
}

export async function deleteSecretValue(id: string, dataRoot?: string): Promise<void> {
  const items = await readSecretsFile(dataRoot)
  if (!(id in items)) {
    return
  }

  const next = { ...items }
  delete next[id]
  await writeSecretsFile(dataRoot, next)
}
