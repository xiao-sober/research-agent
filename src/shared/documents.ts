import type { Issue, Result } from './contracts'
import type { ResearchAnswer } from './research'

export type DocumentFormat = 'txt' | 'md' | 'pdf' | 'image'
export type TextSource = 'local' | 'ocr'
export type DocumentScope = string | readonly string[]
export type OcrState = 'running' | 'completed' | 'partial' | 'failed' | 'unknown'

export interface LocalDocument {
  id: string
  name: string
  format: DocumentFormat
  pages: number
  indexedPages: number
  createdAt: string
}

export interface OcrAttempt {
  id: string
  status: OcrState
  startedAt: string
  finishedAt?: string
  pagesBilled?: number
  providerId?: string
  issue?: Issue
}

export interface DocumentPage {
  document: LocalDocument
  page: number
  text: string
  source?: TextSource
  lastOcr?: OcrAttempt
  version?: string
  isHistorical: boolean
}

export interface DocumentHit {
  documentId: string
  name: string
  format: DocumentFormat
  page: number
  version: string
  startLine: number
  endLine: number
  text: string
}

export type DocumentEvidence = DocumentHit & { id: string; source: TextSource }

export interface DocumentAnswer extends ResearchAnswer {
  kind: 'document-answer'
  id: string
  query: string
  documentId?: string
  documentIds?: string[]
  threadId?: string
  createdAt: string
  evidence: DocumentEvidence[]
  usage?: { inputTokens: number; outputTokens: number }
}

export const documentChannels = {
  list: 'documents:list',
  import: 'documents:import',
  importDropped: 'documents:import-dropped',
  importProgress: 'documents:import-progress',
  page: 'documents:page',
  preview: 'documents:preview',
  search: 'documents:search',
  ocr: 'documents:ocr',
  ask: 'documents:ask',
  answer: 'documents:answer',
  cite: 'documents:cite',
} as const

type ImportResult = { imported: LocalDocument[]; duplicates: LocalDocument[]; failures: { name: string; message: string }[] }
export type DocumentImportProgress = { completed: number; total: number }

export interface DocumentApi {
  list(): Promise<Result<LocalDocument[]>>
  import(): Promise<Result<ImportResult>>
  importDropped(files: File[]): Promise<Result<ImportResult>>
  onImportProgress(listener: (progress: DocumentImportProgress) => void): () => void
  page(documentId: string, page: number): Promise<Result<DocumentPage>>
  preview(documentId: string, page: number): Promise<Result<string>>
  search(term: string, scope?: DocumentScope): Promise<Result<DocumentHit[]>>
  ocr(documentId: string, page: number): Promise<Result<DocumentPage>>
  ask(question: string, scope?: DocumentScope, previewId?: string, thread?: string): Promise<Result<DocumentAnswer>>
  answer(id: string): Promise<Result<DocumentAnswer>>
  cite(id: string, evidenceId: string): Promise<Result<{ page: DocumentPage; evidence: DocumentEvidence }>>
}
