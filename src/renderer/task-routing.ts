import { QUERY_LIMIT, webUrl } from '../shared/contracts'
import { asksForOtherSources, researchLinks } from '../shared/linked-research'

export type TaskKind = 'search' | 'research' | 'read' | 'document-ask' | 'document-search'
export type TaskMode = 'auto' | TaskKind

export const taskLabels: Record<TaskKind, string> = {
  search: '网页搜索',
  research: '智能研究',
  read: '读取链接',
  'document-ask': '文档问答',
  'document-search': '文档检索',
}

const documentFind = /^(?:请\s*)?(?:(?:在|从)(?:所选|当前|本地|这些|全部|所有)?(?:文件|文档)(?:里|中|内)?\s*(?:搜索|搜|检索|查找)|全文检索|(?:find|search) (?:in|within) (?:the )?(?:files|documents))\s*[:：]?\s*/iu
const readRequest = /^(?:请\s*)?(?:帮我\s*)?(?:(?:打开|读取|阅读|查看|读|看)(?:一下)?(?:这个|该)?(?:网页|链接|网址|PDF)?|(?:open|read)\s+(?:this (?:link|page)\s*)?)\s*[:：]?\s*/iu
const exactSearch = /(?:^|\s)(?:-?site|lang|after|before):\S|^["“][^"”]+["”]$/iu
const webSearch = /^(?:请\s*)?(?:帮我\s*)?(?:在网上搜|搜索网页|网页搜索|网上搜|搜一下|搜索|search (?:the web|for))(?=\S|\s)/iu
const localReference = /^(?:请\s*)?(?:帮我\s*)?(?:总结|解读|对比|比较)(?:这[些份篇个]|所选|附件)|(?:这[些份篇个]|当前|所选|本地|附件[的里中]?|我的|全部|所有)\s*(?:文档|文件|PDF)|附件(?:里|中|内容|摘要|有什么|是什么)|\b(?:attached files?|this document|all documents|my files)\b/iu
const researchIntent = /对比|比较|核实|查证|调研|研究一下|请解释|为什么|原因是什么|有何区别|有什么区别|怎么(?:做|用|办|实现|理解|处理)|如何(?:做|用|实现|理解|处理)|根据.{0,20}(?:原文|来源)|^(?:什么是|什么叫|什么情况下|what (?:is|are|does|happens)\b)|\b(?:compare|verify|investigate|explain|why|how to|how do)\b/iu

function singleLink(input: string) {
  const address = input.replace(readRequest, '')
  return !/\s/u.test(address) ? webUrl(address)?.href : undefined
}

export function inferTask(raw: string, mode: TaskMode, hasDocuments: boolean, continuation?: 'research' | 'document-ask') {
  const input = raw.trim()
  const link = singleLink(input)
  const find = documentFind.exec(input)
  const long = [...input].length > QUERY_LIMIT
  const { urls, text } = researchLinks(input)
  let kind: TaskKind
  if (mode !== 'auto') kind = mode
  else if (link) kind = 'read'
  else if (find) kind = 'document-search'
  else if (urls.some((url) => webUrl(url)) && asksForOtherSources(text)) kind = 'research'
  else if (webSearch.test(input)) kind = long ? 'research' : 'search'
  else if (hasDocuments || localReference.test(input)) kind = 'document-ask'
  else if (!long && exactSearch.test(input)) kind = 'search'
  else if (continuation) kind = continuation
  else if (long || /https?:\/\//iu.test(input) || researchIntent.test(input) || /[？?]$/u.test(input)) kind = 'research'
  else kind = 'search'

  return { kind, input: kind === 'read' ? link ?? '' : kind === 'document-search' ? input.slice(find?.[0].length ?? 0) : raw }
}
