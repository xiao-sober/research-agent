import { expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Result } from '../../src/shared/contracts'
import type { DocumentAnswer } from '../../src/shared/documents'
import type { ResearchRecord } from '../../src/shared/research'

type Evidence = { id: string; valid: boolean; text?: string; url?: string; file?: string; page?: number; start?: number; end?: number }

export const readinessTimeout = 30_000
export const researchTimeout = 325_000

export function waitForWorkspace(window: Page) {
  return expect(window.getByRole('textbox', { name: /^(搜索或提问|搜索词)$/ })).toBeEnabled({ timeout: readinessTimeout })
}

export function data<T>(result: Result<T>): T {
  if (result.ok) return result.data
  throw new Error(`${result.issue.code}: ${result.issue.message}`)
}

export async function seedCredential(profile: string) {
  const appData = join(process.env.APPDATA!, 'Research Agent')
  const installed = new DatabaseSync(join(appData, 'workspace.sqlite'), { readOnly: true })
  try {
    const row = installed.prepare("SELECT value FROM settings WHERE key = 'deepseek-key'").get() as { value: Uint8Array } | undefined
    if (!row) throw new Error('Configure a DeepSeek API Key in the installed app before running the live evaluation.')
    const isolated = new DatabaseSync(join(profile, 'workspace.sqlite'))
    try { isolated.prepare('INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)').run('deepseek-key', row.value) }
    finally { isolated.close() }
  } finally { installed.close() }
  // Electron's encrypted SQLite value also depends on the Chromium key owned by this Windows user.
  const localState = JSON.parse(await readFile(join(appData, 'Local State'), 'utf8')) as { os_crypt: object }
  await writeFile(join(profile, 'Local State'), JSON.stringify({ os_crypt: localState.os_crypt }), 'utf8')
}

export async function researchEvidence(window: Page, record: ResearchRecord): Promise<Evidence[]> {
  const ids = new Set(record.answer?.findings.flatMap(({ citations }) => citations.map(({ id }) => id)))
  const evidence: Evidence[] = []
  for (const id of ids) {
    const result = await window.evaluate(({ task, ref }) => self.desktop.openCitation(task, ref), { task: record.id, ref: id })
    if (!result.ok) { evidence.push({ id, valid: false }); continue }
    const { snapshot, startLine, endLine, text } = result.data
    const actual = snapshot.markdown.split(/\r?\n/).slice(startLine - 1, endLine).join('\n').trim()
    evidence.push({ id, valid: !!actual && actual.includes(text.trim()), text, url: snapshot.url, start: startLine, end: endLine })
  }
  return evidence
}

export async function documentEvidence(window: Page, answer: DocumentAnswer): Promise<Evidence[]> {
  const ids = new Set(answer.findings.flatMap(({ citations }) => citations.map(({ id }) => id)))
  const evidence: Evidence[] = []
  for (const id of ids) {
    const result = await window.evaluate(({ task, ref }) => self.desktop.documents.cite(task, ref), { task: answer.id, ref: id })
    if (!result.ok) { evidence.push({ id, valid: false }); continue }
    const { page, evidence: anchor } = result.data
    const actual = page.text.split(/\r?\n/).slice(anchor.startLine - 1, anchor.endLine).join('\n').trim()
    evidence.push({ id, valid: !!actual && actual.includes(anchor.text.trim()) && page.version === anchor.version,
      text: anchor.text, file: page.document.name, page: page.page, start: anchor.startLine, end: anchor.endLine })
  }
  return evidence
}
