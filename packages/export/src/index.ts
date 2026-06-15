import { generateWorkflowGraphMermaid } from '@workflow-radar/workflow-core'
import type { WorkflowCase, WorkflowGraph } from '../../shared/src/types'

export interface RadarComparisonExport {
  scoreLocked: boolean
  scoreAvailable: boolean
  score?: number
  scoreExplanation?: {
    summary: string
    formula: string
    componentBreakdown: Record<string, number>
  }
  timings?: {
    totalMinutes: number
    longestPathMinutes: number
  }
  missingRequirements: string[]
}

export interface LlmComparisonExport {
  status: 'pending' | 'ready' | 'failed'
  provider?: string | null
  officialScore?: number
  llmSuggestedScore?: number
  scoreDiff?: number
  analysis?: {
    summary: string
    keyInsights: string[]
    suggestedScore?: number
  } | string
}

export interface RevisionSuggestionExport {
  id: string
  source: string
  content: string
  status: string
  note?: string
  createdAt: string
}

export interface CaseMarkdownExportInput {
  caseRecord: WorkflowCase
  workflowGraph?: WorkflowGraph | null
  radar: RadarComparisonExport
  llmComparison?: LlmComparisonExport | null
  revisionSuggestions: RevisionSuggestionExport[]
  includeLlmCompare?: boolean
  includeDraftWarning?: boolean
  draftMissingRequirements?: string[]
}

function toYamlValue(value: string | number | undefined | null): string {
  if (value === undefined || value === null) {
    return 'null'
  }
  if (typeof value === 'number') {
    return value.toString()
  }
  return JSON.stringify(value)
}

function pushLines(lines: string[], values: string[]) {
  lines.push(...values.filter((line) => line.length > 0))
}

function normalizeStatus(value: string): string {
  return value.trim().length > 0 ? value : '未提供'
}

function renderCaseData(caseRecord: WorkflowCase): string[] {
  return [
    '# ' + caseRecord.title,
    '',
    '## 案例資料',
    `- 模式：${caseRecord.mode}`,
    `- 狀態：${caseRecord.status}`,
    `- 來源：${caseRecord.source}`,
    `- 行業：${normalizeStatus(caseRecord.industry ?? '')}`,
    `- 角色：${normalizeStatus(caseRecord.role ?? '')}`,
    `- 頻率：${caseRecord.frequency ?? '未提供'}`,
    `- 建立時間：${caseRecord.createdAt}`,
    `- 更新時間：${caseRecord.updatedAt}`,
    `- 標籤：${caseRecord.tags.length > 0 ? caseRecord.tags.join('、') : '未設定'}`,
    `- 類別：${normalizeStatus(caseRecord.category ?? '')}`,
    '',
  ]
}

function renderInterviewNotes(caseRecord: WorkflowCase): string[] {
  return [
    '## 訪談快記',
    normalizeStatus(caseRecord.interviewNotes),
    '',
  ]
}

function renderWorkflowDetails(workflowGraph: WorkflowGraph | null | undefined): string[] {
  if (!workflowGraph) {
    return [
      '## 流程',
      '尚未建立流程圖。',
      '',
    ]
  }

  return [
    '## 流程',
    `- 節點數：${workflowGraph.nodes.length}`,
    `- 連線數：${workflowGraph.edges.length}`,
    '',
    '## Mermaid 流程圖',
    '```mermaid',
    generateWorkflowGraphMermaid(workflowGraph),
    '```',
    '',
  ]
}

function renderRadarSection(radar: RadarComparisonExport): string[] {
  const lines: string[] = [
    '## Workflow Friction Score',
    `分數：${radar.scoreLocked || radar.score === undefined ? '未解鎖' : `${radar.score}`}`,
    `說明：${radar.scoreExplanation?.summary ?? '尚未解鎖'}`,
  ]

  if (!radar.scoreLocked && radar.scoreExplanation) {
    lines.push(
      `公式：${radar.scoreExplanation.formula}`,
      `耗時總計：${radar.timings?.totalMinutes ?? 0} 分`,
      `最長路徑：${radar.timings?.longestPathMinutes ?? 0} 分`,
    )
  }

  lines.push('')

  return lines
}

function renderLlmSection(input: CaseMarkdownExportInput): string[] {
  if (!input.includeLlmCompare) {
    return ['## AI 分析', '本次匯出未勾選 AI 分析。', '']
  }

  if (!input.llmComparison) {
    return ['## AI 分析', '未執行 LLM Compare。', '']
  }

  const analysis = input.llmComparison
  const analysisBody =
    typeof analysis.analysis === 'string' ? analysis.analysis : JSON.stringify(analysis.analysis) ?? '未提供'
  const insights = typeof analysis.analysis === 'object' ? analysis.analysis.keyInsights : []
  const insightLines = insights.map((insight) => `- ${insight}`)

  return [
    '## AI 分析',
    `- 狀態：${analysis.status}`,
    `- 提供者：${analysis.provider ?? '未設定'}`,
    `- 官方分數：${analysis.officialScore ?? '未提供'}`,
    `- LLM 建議分數：${analysis.llmSuggestedScore ?? '未提供'}`,
    `- 分差：${analysis.scoreDiff ?? '未提供'}`,
    '',
    `分析：${normalizeStatus(analysisBody)}`,
    ...(insightLines.length > 0 ? insightLines : []),
    '',
  ]
}

function renderBusinessAnalysisSection(): string[] {
  return [
    '## 商業分析',
    '- 接案價值：未定義',
    '- SaaS 潛力：未定義',
    '',
  ]
}

function renderRevisionSuggestionsSection(suggestions: RevisionSuggestionExport[]): string[] {
  if (suggestions.length === 0) {
    return [
      '## 修訂建議',
      '目前無修訂建議。',
      '',
    ]
  }

  const lines: string[] = ['## 修訂建議']
  for (const suggestion of suggestions) {
    lines.push(`### ${suggestion.source}`)
    lines.push(`- 狀態：${suggestion.status}`)
    lines.push(`- 內容：${normalizeStatus(suggestion.content)}`)
    if (suggestion.note !== undefined && suggestion.note.trim().length > 0) {
      lines.push(`- 備註：${suggestion.note}`)
    }
    lines.push(`- 建立時間：${suggestion.createdAt}`)
    lines.push('')
  }

  return lines
}

export function buildCaseMarkdownExport(input: CaseMarkdownExportInput): string {
  const lines: string[] = []
  const caseRecord = input.caseRecord
  const draftMissing = input.draftMissingRequirements ?? []

  lines.push('---')
  pushLines(lines, [
    `id: ${toYamlValue(caseRecord.id)}`,
    `title: ${toYamlValue(caseRecord.title)}`,
    `mode: ${toYamlValue(caseRecord.mode)}`,
    `status: ${toYamlValue(caseRecord.status)}`,
    `source: ${toYamlValue(caseRecord.source)}`,
    `industry: ${toYamlValue(caseRecord.industry ?? '')}`,
    `role: ${toYamlValue(caseRecord.role ?? '')}`,
    `frequency: ${toYamlValue(caseRecord.frequency ?? '')}`,
    `tags: ${JSON.stringify(caseRecord.tags)}`,
    `category: ${toYamlValue(caseRecord.category ?? '')}`,
    `createdAt: ${toYamlValue(caseRecord.createdAt)}`,
    `updatedAt: ${toYamlValue(caseRecord.updatedAt)}`,
    `exportedAt: ${toYamlValue(new Date().toISOString())}`,
  ])
  lines.push('---')
  lines.push('')

  if (input.includeDraftWarning) {
    pushLines(lines, [
      '## 訪談草稿',
      '狀態：訪談草稿',
      `缺漏清單：${draftMissing.length > 0 ? draftMissing.join('、') : '目前無缺漏'}`,
      '',
    ])
  }

  pushLines(lines, renderCaseData(caseRecord))
  pushLines(lines, renderInterviewNotes(caseRecord))
  pushLines(lines, renderWorkflowDetails(input.workflowGraph))
  pushLines(lines, renderRadarSection(input.radar))
  pushLines(lines, renderLlmSection(input))
  pushLines(lines, renderBusinessAnalysisSection())
  pushLines(lines, renderRevisionSuggestionsSection(input.revisionSuggestions))

  return lines.join('\n')
}
