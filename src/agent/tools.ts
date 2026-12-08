import { z } from 'zod'
import type { ToolDefinition } from '../providers/deepseek/flash'

const goal = z.string().trim().min(1).max(240)
export const searchArgs = z.object({ query: z.string(), gap: goal }).strict()
export const readArgs = z.object({ sourceId: z.string().regex(/^S\d+$/), focus: goal }).strict()
export const findDocumentArgs = z.object({
  title: z.string().trim().min(1).max(80), site: z.string().trim().min(1).max(90),
  keywords: z.string().trim().max(48), gap: goal,
}).strict()
export const readUrlArgs = z.object({ url: z.string().max(8192), focus: goal }).strict()

export const researchTools: readonly ToolDefinition[] = [
  { type: 'function', function: {
    name: 'search_web',
    description: 'Search public webpages. Once original pages have been read, use this for a concrete unresolved gap and say what remains missing.',
    parameters: { type: 'object', properties: {
      query: { type: 'string', description: 'Search query, at most 128 Unicode characters. Quoted phrases and site: can be used.' },
      gap: { type: 'string', description: 'One short public-facing description of the specific fact or source this query needs to establish.' },
    }, required: ['query', 'gap'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'read_web',
    description: 'Read an original webpage by its registered S-number. Returns verbatim evidence passages labeled with E-numbers. Search snippets are leads only.',
    parameters: { type: 'object', properties: {
      sourceId: { type: 'string', description: 'Candidate S-number from search results or user-provided links.' },
      focus: { type: 'string', description: 'The fact or terms to locate in the original text, preferably in the language of the source.' },
    }, required: ['sourceId', 'focus'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'find_document',
    description: 'Find a named primary document by its published title on its owner’s site. Use one query per requested document. Reads matching indexed page text when available and returns the resulting citeable E-number passages.',
    parameters: { type: 'object', properties: {
      title: { type: 'string', description: 'The actual published page title in the source language, without quotation marks.' },
      site: { type: 'string', description: 'Authoritative hostname, optionally followed by a language or documentation path. No scheme.' },
      keywords: { type: 'string', description: 'One or two short distinctive terms in the source language. Empty if title suffices.' },
      gap: { type: 'string', description: 'The specific fact or document to establish, in the user’s language.' },
    }, required: ['title', 'site', 'keywords', 'gap'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'read_public_url',
    description: 'Read a specific known official public document URL when it is absent from search or indexed text is incomplete. A URL is a lead until reading returns the needed evidence.',
    parameters: { type: 'object', properties: {
      url: { type: 'string', description: 'Exact public HTTP or HTTPS document URL.' },
      focus: { type: 'string', description: 'The precise fact and terms to locate, including source-language terms.' },
    }, required: ['url', 'focus'], additionalProperties: false },
  } },
]
