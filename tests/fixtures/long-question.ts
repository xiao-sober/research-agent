import { RESEARCH_LIMIT } from '../../src/shared/research'

export const openingQuestion = '1、请核实 ALPHA-CHECK 的审批代号。'
export const closingQuestion = '2、最后请核实 OMEGA-CHECK 的交接代号，并引用原文。'
export const archiveScope = 'site:example.org lang:zh after:2025-01-01'
const context = '这是一段仅用于演练的背景。'
const remaining = RESEARCH_LIMIT - [...`${openingQuestion}\n${archiveScope}\n\n${closingQuestion}`].length
const padding = context.repeat(Math.ceil(remaining / context.length)).slice(0, remaining)
export const longQuestion = `${openingQuestion}\n${archiveScope}\n${padding}\n${closingQuestion}`
