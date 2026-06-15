import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'

export async function applyMigrations(databasePath: string) {
  const sqlite = new Database(databasePath)
  const db = drizzle(sqlite, { schema })
  const migrationsFolder = resolve(fileURLToPath(new URL('./migrations', import.meta.url)))

  await migrate(db, { migrationsFolder })
  return { sqlite, db }
}
