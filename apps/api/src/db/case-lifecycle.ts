import { randomUUID } from 'node:crypto'
import { and, desc, eq, lt, like, ne, or, sql } from 'drizzle-orm'
import type {
  CaseStatus,
  WorkflowCase,
  WorkflowGraph,
  WorkflowGraphStorageRow,
} from '../../../../packages/shared/src/types'
import { ensureDataRoot } from '../data-root'
import { resolveDataRoot } from '../data-root'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import Database from 'better-sqlite3'
import { deserializeWorkflowGraph } from '@workflow-radar/workflow-core'
import * as schema from './schema'
import { applyMigrations } from './migrate'
import { cases, revisionSuggestions, workflowGraphs } from './schema'

export interface CaseCreateInput {
  mode: 'training' | 'interview'
  title: string
  interviewNotes: string
  source?: 'custom' | 'demo' | 'imported'
  industry?: string
  role?: string
  frequency?: 'daily' | 'weekly' | 'monthly' | 'irregular'
  workflowOutline?: string
  tags?: string[]
  category?: string
}

export interface CasePatchInput {
  title?: string
  mode?: 'training' | 'interview'
  status?: 'draft' | 'complete' | 'deleted'
  source?: 'custom' | 'demo' | 'imported'
  industry?: string
  role?: string
  frequency?: 'daily' | 'weekly' | 'monthly' | 'irregular'
  interviewNotes?: string
  workflowOutline?: string
  tags?: string[]
  category?: string
}

export interface CaseWorkflowGraphInput {
  workflowGraph: WorkflowGraph
}

export interface RevisionSuggestion {
  id: string
  caseId: string
  source: string
  content: string
  status: 'pending' | 'accepted' | 'rejected'
  note?: string
  createdAt: string
  updatedAt: string
}

export interface RevisionSuggestionPatchInput {
  status?: 'pending' | 'accepted' | 'rejected'
  note?: string
}

interface DbConnection {
  sqlite: Database.Database
  db: ReturnType<typeof drizzle>
}

const connectionCache = new Map<string, DbConnection>()

type WorkflowGraphRow = WorkflowGraphStorageRow

interface SearchCaseRow {
  caseRecord: {
    id: string
    mode: 'training' | 'interview'
    status: CaseStatus
    source: 'custom' | 'demo' | 'imported'
    title: string
    industry: string | null
    role: string | null
    frequency: 'daily' | 'weekly' | 'monthly' | 'irregular' | null
    interviewNotes: string
    workflowOutline: string | null
    tags: string
    category: string | null
    deletedAt: string | null
    createdAt: string
    updatedAt: string
  }
  workflowGraph: WorkflowGraphRow | null
}

interface WorkflowGraphStorageRecord {
  caseId: string
  nodes: string
  edges: string
  layout: string
  createdAt: string
  updatedAt: string
}

function escapeLikePattern(value: string): string {
  return value.replace(/[%_\\]/g, '\\$&')
}

function toWorkflowCase(record: typeof cases.$inferSelect, workflowGraph?: WorkflowGraph | undefined): WorkflowCase {
  return {
    id: record.id,
    mode: record.mode,
    status: record.status,
    source: record.source,
    title: record.title,
    industry: record.industry ?? undefined,
    role: record.role ?? undefined,
    frequency: record.frequency ?? undefined,
    interviewNotes: record.interviewNotes,
    workflowOutline: record.workflowOutline ?? undefined,
    tags: parseTags(record.tags),
    category: record.category ?? undefined,
    workflowGraph,
    deletedAt: record.deletedAt ?? undefined,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function parseTags(raw: string | null): string[] {
  if (!raw) {
    return []
  }
  try {
    const value = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function nowISO(): string {
  return new Date().toISOString()
}

export async function getCaseConnection(dataRootInput?: string): Promise<DbConnection> {
  const root = resolveDataRoot(dataRootInput)
  const cached = connectionCache.get(root)
  if (cached) {
    return cached
  }

  const paths = ensureDataRoot(root)
  const sqlite = new Database(paths.databasePath)
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  await applyMigrations(paths.databasePath)

  const connection: DbConnection = { sqlite, db: db as ReturnType<typeof drizzle> }
  connectionCache.set(root, connection)
  return connection
}

export function resetCaseConnectionCache(): void {
  for (const connection of connectionCache.values()) {
    connection.sqlite.close()
  }
  connectionCache.clear()
}

export async function createCase(input: CaseCreateInput, dataRoot?: string): Promise<WorkflowCase> {
  const { db } = await getCaseConnection(dataRoot)
  const id = randomUUID()
  const createdAt = nowISO()
  const tags = input.tags ?? []

  const inserted = await db
    .insert(cases)
    .values({
      id,
      mode: input.mode,
      status: 'draft' as CaseStatus,
      source: input.source ?? 'custom',
      title: input.title,
      industry: input.industry,
      role: input.role,
      frequency: input.frequency,
      interviewNotes: input.interviewNotes,
      workflowOutline: input.workflowOutline,
      tags: JSON.stringify(tags),
      category: input.category,
      deletedAt: null,
      createdAt,
      updatedAt: createdAt,
    })
    .returning()

  const caseRecord = inserted[0]
  if (!caseRecord) {
    throw new Error('case creation failed')
  }

  return toWorkflowCase(caseRecord)
}

export async function listCases(includeDeleted = false, dataRoot?: string): Promise<WorkflowCase[]> {
  const { db } = await getCaseConnection(dataRoot)
  const query = includeDeleted ? db.select().from(cases) : db.select().from(cases).where(ne(cases.status, 'deleted'))
  const rows = await query.orderBy(desc(cases.createdAt))

  return rows.map((row) => toWorkflowCase(row))
}

export async function searchCases(
  query: string,
  includeDeleted = false,
  dataRoot?: string,
): Promise<WorkflowCase[]> {
  const { db } = await getCaseConnection(dataRoot)
  const trimmed = query.trim()

  if (trimmed.length === 0) {
    return listCases(includeDeleted, dataRoot)
  }

  const pattern = `%${escapeLikePattern(trimmed.toLowerCase())}%`
  const searchCondition = or(
    like(sql`lower(${cases.title})`, pattern),
    like(sql`lower(coalesce(${cases.industry}, ''))`, pattern),
    like(sql`lower(coalesce(${cases.role}, ''))`, pattern),
    like(sql`lower(coalesce(${cases.interviewNotes}, ''))`, pattern),
    like(sql`lower(coalesce(${cases.workflowOutline}, ''))`, pattern),
    like(sql`lower(coalesce(${workflowGraphs.nodes}, ''))`, pattern),
    like(sql`lower(coalesce(${workflowGraphs.edges}, ''))`, pattern),
    like(sql`lower(coalesce(${workflowGraphs.layout}, ''))`, pattern),
    like(sql`lower(coalesce(${cases.category}, ''))`, pattern),
    like(sql`lower(coalesce(${cases.tags}, ''))`, pattern),
  )

  const statusFilter = includeDeleted ? undefined : ne(cases.status, 'deleted')
  const whereCondition = statusFilter ? and(statusFilter, searchCondition) : searchCondition

  const rows = await db
    .select({
      caseRecord: cases,
      workflowGraph: {
        nodes: workflowGraphs.nodes,
        edges: workflowGraphs.edges,
        layout: workflowGraphs.layout,
      },
    })
    .from(cases)
    .leftJoin(workflowGraphs, eq(workflowGraphs.caseId, cases.id))
    .where(whereCondition)
    .orderBy(desc(cases.createdAt))

  const casesById = new Map<string, WorkflowCase>()

  for (const row of rows as SearchCaseRow[]) {
    const record = row.caseRecord
    const existing = casesById.get(record.id)
    const graph = row.workflowGraph ? deserializeWorkflowGraph(row.workflowGraph) : undefined

    if (!existing) {
      casesById.set(record.id, toWorkflowCase(record, graph))
      continue
    }

    if (!existing.workflowGraph && graph) {
      casesById.set(record.id, toWorkflowCase(record, graph))
    }
  }

  return [...casesById.values()]
}

export async function listRevisionSuggestions(caseId: string, dataRoot?: string): Promise<RevisionSuggestion[]> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db
    .select()
    .from(revisionSuggestions)
    .where(eq(revisionSuggestions.caseId, caseId))

  return rows.map((row) => ({
    ...row,
    note: row.note ?? undefined,
  }))
}

export async function createRevisionSuggestion(
  caseId: string,
  input: {
    source: string
    content: string
    status?: 'pending' | 'accepted' | 'rejected'
    note?: string
  },
  dataRoot?: string,
): Promise<RevisionSuggestion> {
  const { db } = await getCaseConnection(dataRoot)
  const now = nowISO()
  const id = randomUUID()

  const inserted = await db
    .insert(revisionSuggestions)
    .values({
      id,
      caseId,
      source: input.source,
      content: input.content,
      status: input.status ?? 'pending',
      note: input.note,
      createdAt: now,
      updatedAt: now,
    })
    .returning()

  if (inserted.length === 0) {
    throw new Error('revision suggestion creation failed')
  }

  return inserted[0] as RevisionSuggestion
}

export async function updateRevisionSuggestion(
  caseId: string,
  suggestionId: string,
  input: RevisionSuggestionPatchInput,
  dataRoot?: string,
): Promise<RevisionSuggestion | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const now = nowISO()

  const updates: Record<string, unknown> = { updatedAt: now }
  if (input.status !== undefined) {
    updates.status = input.status
  }
  if (input.note !== undefined) {
    updates.note = input.note
  }

  const updated = await db
    .update(revisionSuggestions)
    .set(updates)
    .where(and(eq(revisionSuggestions.caseId, caseId), eq(revisionSuggestions.id, suggestionId)))
    .returning()

  return updated[0] as RevisionSuggestion | undefined
}

export async function purgeExpiredDeletedCases(retentionDays = 30, dataRoot?: string): Promise<number> {
  const { db } = await getCaseConnection(dataRoot)
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString()

  const rows = await db
    .delete(cases)
    .where(and(eq(cases.status, 'deleted'), lt(cases.deletedAt, cutoff)))
    .returning({ id: cases.id })

  return rows.length
}

export async function getCaseById(id: string, dataRoot?: string): Promise<WorkflowCase | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db
    .select({
      caseRecord: cases,
      workflowGraph: {
        nodes: workflowGraphs.nodes,
        edges: workflowGraphs.edges,
        layout: workflowGraphs.layout,
      },
    })
    .from(cases)
    .leftJoin(workflowGraphs, eq(workflowGraphs.caseId, cases.id))
    .where(eq(cases.id, id))
    .limit(1)

  if (rows.length === 0) {
    return undefined
  }

  const row = rows[0] as SearchCaseRow

  const workflowGraph = row.workflowGraph ? deserializeWorkflowGraph(row.workflowGraph) : undefined

  return toWorkflowCase(row.caseRecord, workflowGraph)
}

export async function patchCase(id: string, input: CasePatchInput, dataRoot?: string): Promise<WorkflowCase | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const now = nowISO()
  const updates: Record<string, unknown> = { updatedAt: now }
  if (input.title !== undefined) updates.title = input.title
  if (input.mode !== undefined) updates.mode = input.mode
  if (input.status !== undefined) updates.status = input.status as CaseStatus
  if (input.source !== undefined) updates.source = input.source
  if (input.industry !== undefined) updates.industry = input.industry
  if (input.role !== undefined) updates.role = input.role
  if (input.frequency !== undefined) updates.frequency = input.frequency
  if (input.interviewNotes !== undefined) updates.interviewNotes = input.interviewNotes
  if (input.workflowOutline !== undefined) updates.workflowOutline = input.workflowOutline
  if (input.tags !== undefined) updates.tags = JSON.stringify(input.tags)
  if (input.category !== undefined) updates.category = input.category

  await db
    .update(cases)
    .set(updates)
    .where(eq(cases.id, id))

  return getCaseById(id, dataRoot)
}

export async function getCaseWorkflowGraph(id: string, dataRoot?: string): Promise<WorkflowGraph | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const rows = await db
    .select({
      caseId: workflowGraphs.caseId,
      nodes: workflowGraphs.nodes,
      edges: workflowGraphs.edges,
      layout: workflowGraphs.layout,
      createdAt: workflowGraphs.createdAt,
      updatedAt: workflowGraphs.updatedAt,
    })
    .from(workflowGraphs)
    .where(eq(workflowGraphs.caseId, id))
    .limit(1)

  if (rows.length === 0) {
    return undefined
  }

  return deserializeWorkflowGraph(rows[0] as WorkflowGraphStorageRecord)
}

export async function upsertCaseWorkflowGraph(
  caseId: string,
  workflowGraph: WorkflowGraph,
  dataRoot?: string,
): Promise<WorkflowGraph | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const caseRecord = await getCaseById(caseId, dataRoot)
  if (!caseRecord) {
    return undefined
  }

  const now = nowISO()
  const rows = await db
    .select({ id: workflowGraphs.id })
    .from(workflowGraphs)
    .where(eq(workflowGraphs.caseId, caseId))
    .limit(1)

  const payload = {
    nodes: JSON.stringify(workflowGraph.nodes),
    edges: JSON.stringify(workflowGraph.edges),
    layout: JSON.stringify(workflowGraph.layout),
    updatedAt: now,
  }

  if (rows.length > 0) {
    await db.update(workflowGraphs).set(payload).where(eq(workflowGraphs.id, rows[0]!.id))
    return workflowGraph
  }

  const id = randomUUID()
  await db.insert(workflowGraphs).values({
    id,
    caseId,
    nodes: payload.nodes,
    edges: payload.edges,
    layout: payload.layout,
    createdAt: now,
    updatedAt: now,
  })

  return workflowGraph
}

export async function softDeleteCase(id: string, dataRoot?: string): Promise<boolean> {
  const { db } = await getCaseConnection(dataRoot)
  const now = nowISO()
  await db.update(cases).set({ status: 'deleted' as CaseStatus, deletedAt: now }).where(eq(cases.id, id))
  const row = await getCaseById(id, dataRoot)
  return row !== undefined && row.status === 'deleted'
}

export async function restoreCase(id: string, dataRoot?: string): Promise<WorkflowCase | undefined> {
  const { db } = await getCaseConnection(dataRoot)
  const now = nowISO()
  await db.update(cases).set({ status: 'draft' as CaseStatus, deletedAt: null, updatedAt: now }).where(eq(cases.id, id))
  return getCaseById(id, dataRoot)
}

export async function permanentDeleteCase(id: string, dataRoot?: string): Promise<boolean> {
  const { db } = await getCaseConnection(dataRoot)
  const row = await getCaseById(id, dataRoot)
  if (!row) {
    return false
  }
  await db.delete(cases).where(eq(cases.id, id))
  const recheck = await getCaseById(id, dataRoot)
  return recheck === undefined
}
