import { queryError, webUrl } from './contracts'

export function researchLinks(question: string) {
  const urls: string[] = []
  const text = question.replace(
    /\[([^\]\r\n]+)\]\((https?:\/\/[^\s<>]+?)\)(?=[\s.,!?;:，。；、！？）】]|$)|(https?:\/\/[^\s<>"'，。；、！？）】]+)/giu,
    (_match, label: string | undefined, linked: string | undefined, address: string | undefined) => {
      if (linked !== undefined) {
        urls.push(linked)
        return label && !webUrl(label) ? ` ${label} ` : ' '
      }
      const url = address!.replace(/[.,!?;]+$/u, '')
      const unmatched = Math.max(0, url.split(')').length - url.split('(').length)
      const suffix = url.match(/\)+$/u)?.[0].length ?? 0
      urls.push(url.slice(0, url.length - Math.min(unmatched, suffix)))
      return ' '
    }).replace(/\s+/gu, ' ').trim()
  return { urls, text }
}

export function asksForOtherSources(text: string) {
  const limitedToOriginals = /(?:只(?:能|可)?|仅)\s*(?:参考|使用|依据|查看|读取|看|读)\s*(?:这个|这页|这篇|这份|该|上述|原文|原站|此链接|此页面|所给|我提供|我给)|(?:不要|无需|不用)\s*(?:再)?\s*(?:联网|搜索|补搜)|\b(?:only use|use only|do not search|don't search)\b/iu
  if (limitedToOriginals.test(text)) return false
  const comparison = /类似|相似|同类|替代|其他\s*(?:网站|平台|来源|链接|资料|文档|资源)|别的\s*(?:网站|平台|来源|链接|资料|文档)|\b(?:alternatives?|similar|other (?:sites|sources|websites|documents|resources))\b/iu
  const discovery = /找一下|找找|推荐|另查|查一下|有哪些|有没有|还有|是否存在|(?:^|[\s，,。！？；;]|请|帮我|再|然后|并)\s*(?:找|搜|查找|检索)|\b(?:find|search|look for|recommend|suggest|are there|which)\b/iu
  const followUpSearch = /(?:再|另外|然后|同时|并|接着)\s*(?:帮我\s*)?(?:找|搜|检索|查找|查一下)|\b(?:then|also)\s+(?:find|search|look for)\b/iu
  return (comparison.test(text) && discovery.test(text)) || followUpSearch.test(text)
}

export function linkedSearchQuery(text: string) {
  const query = text.replace(/^(?:请\s*)?(?:打开|读取|阅读|查看|看一下)(?:\s*(?:这个|该|给出的)?(?:网页|网站|链接|网址|文档))?\s*[,，、；;。:：]\s*/u, '')
  if (!queryError(query)) return query
  const operators = searchOperators(query)
  for (const clause of query.split(/[。！？；;]+/u).map((value) => value.trim())) {
    if (!asksForOtherSources(clause)) continue
    const focused = [clause, ...operators.filter((operator) => !clause.includes(operator))].join(' ')
    if (!queryError(focused)) return focused
  }
}

export function searchOperators(value: string) {
  return [...new Set([...value.matchAll(/(?:^|[\s，；;])(-?(?:site|lang|before|after):[^\s，。！？；;]+)/giu)]
    .map(([, operator]) => operator))]
}
