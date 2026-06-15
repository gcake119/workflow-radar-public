import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const caseModeEnum = ['training', 'interview'] as const
export const caseStatusEnum = ['draft', 'complete', 'deleted'] as const
export const caseSourceEnum = ['custom', 'demo', 'imported'] as const
export const frequencyEnum = ['daily', 'weekly', 'monthly', 'irregular'] as const
export const llmCompareStatusEnum = ['pending', 'ready', 'failed'] as const
export const revisionStatusEnum = ['pending', 'accepted', 'rejected'] as const

export const cases = sqliteTable(
  'cases',
  {
    id: text('id').primaryKey(),
    mode: text('mode').$type<(typeof caseModeEnum)[number]>().notNull(),
    status: text('status').$type<(typeof caseStatusEnum)[number]>().notNull(),
    source: text('source').$type<(typeof caseSourceEnum)[number]>().notNull(),
    title: text('title').notNull(),
    industry: text('industry'),
    role: text('role'),
    frequency: text('frequency').$type<(typeof frequencyEnum)[number]>(),
    interviewNotes: text('interview_notes').notNull(),
    workflowOutline: text('workflow_outline'),
    tags: text('tags').notNull().default('[]'),
    category: text('category'),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    statusIdx: index('cases_status_idx').on(table.status),
    modeIdx: index('cases_mode_idx').on(table.mode),
    sourceIdx: index('cases_source_idx').on(table.source),
    deletedAtIdx: index('cases_deleted_at_idx').on(table.deletedAt),
  }),
)

export const workflowGraphs = sqliteTable('workflow_graphs', {
  id: text('id').primaryKey(),
  caseId: text('case_id')
    .notNull()
    .references(() => cases.id, { onDelete: 'cascade' }),
  nodes: text('nodes').notNull().default('[]'),
  edges: text('edges').notNull().default('[]'),
  layout: text('layout').notNull().default('{}'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const llmComparisons = sqliteTable('llm_comparisons', {
  id: text('id').primaryKey(),
  caseId: text('case_id')
    .notNull()
    .references(() => cases.id, { onDelete: 'cascade' }),
  provider: text('provider'),
  officialScore: integer('official_score'),
  llmSuggestedScore: integer('llm_suggested_score'),
  analysis: text('analysis'),
  status: text('status').$type<(typeof llmCompareStatusEnum)[number]>().notNull().default('pending'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const revisionSuggestions = sqliteTable(
  'revision_suggestions',
  {
    id: text('id').primaryKey(),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    content: text('content').notNull(),
    status: text('status').$type<(typeof revisionStatusEnum)[number]>().notNull().default('pending'),
    note: text('note'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    caseIdx: index('revision_suggestions_case_idx').on(table.caseId),
  }),
)

export const settings = sqliteTable(
  'settings',
  {
    id: text('id').primaryKey(),
    value: text('value').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    updatedAtIdx: index('settings_updated_at_idx').on(table.updatedAt),
  }),
)

export const allTables = {
  cases,
  workflowGraphs,
  llmComparisons,
  revisionSuggestions,
  settings,
}
