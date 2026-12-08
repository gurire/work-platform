/**
 * Text with simple formatting, turned into blocks a page can draw: headings, paragraphs, lists,
 * quotes, code, and inline bold, italic, code, links and mentions.
 *
 * This only describes the text. Nothing is ever run or inserted as markup: a page draws each
 * piece as text, and a link is kept only when it is a web or mail address.
 */
export type RichInline =
  | { readonly kind: 'text' | 'bold' | 'italic' | 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly text: string; readonly url: string }
  | { readonly kind: 'mention'; readonly name: string; readonly userId: string }

export type RichBlock =
  | { readonly kind: 'heading'; readonly level: number; readonly inline: RichInline[] }
  | { readonly kind: 'para'; readonly lines: RichInline[][] }
  | {
      readonly kind: 'list'
      readonly ordered: boolean
      readonly items: { readonly depth: number; readonly inline: RichInline[] }[]
    }
  | { readonly kind: 'quote'; readonly lines: RichInline[][] }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'rule' }

const SAFE_URL = /^(https?:\/\/|mailto:)[^\s<>"]+$/i

/** One pattern per inline form, tried in this order at each position. */
const INLINE =
  /@\[([^\]\n]{1,80})\]\(([A-Za-z0-9_-]{1,64})\)|\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<![\w/])_([^_\n]+)_(?![\w/])|(https?:\/\/[^\s<>"]+)/g

export function parseInline(text: string): RichInline[] {
  const out: RichInline[] = []
  let last = 0
  const push = (piece: RichInline) => {
    const prev = out[out.length - 1]
    if (piece.kind === 'text' && prev?.kind === 'text')
      out[out.length - 1] = { kind: 'text', text: prev.text + piece.text }
    else out.push(piece)
  }
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) push({ kind: 'text', text: text.slice(last, at) })
    last = at + m[0].length
    if (m[1] !== undefined && m[2] !== undefined)
      push({ kind: 'mention', name: m[1], userId: m[2] })
    else if (m[3] !== undefined && m[4] !== undefined) {
      if (SAFE_URL.test(m[4])) push({ kind: 'link', text: m[3], url: m[4] })
      else push({ kind: 'text', text: m[0] })
    } else if (m[5] !== undefined) push({ kind: 'code', text: m[5] })
    else if (m[6] !== undefined) push({ kind: 'bold', text: m[6] })
    else if (m[7] !== undefined) push({ kind: 'italic', text: m[7] })
    else if (m[8] !== undefined) {
      // A full stop or bracket right after an address belongs to the sentence, not the address.
      const url = m[8].replace(/[.,;:!?)\]]+$/, '')
      push({ kind: 'link', text: url, url })
      if (url.length < m[8].length) push({ kind: 'text', text: m[8].slice(url.length) })
    }
  }
  if (last < text.length) push({ kind: 'text', text: text.slice(last) })
  return out
}

export function parseRichText(source: string | null | undefined): RichBlock[] {
  if (!source) return []
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: RichBlock[] = []
  let para: RichInline[][] = []
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: 'para', lines: para })
    para = []
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (/^```/.test(line.trim())) {
      flush()
      const code: string[] = []
      i += 1
      while (i < lines.length && !/^```/.test((lines[i] ?? '').trim())) {
        code.push(lines[i] ?? '')
        i += 1
      }
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      blocks.push({ kind: 'heading', level: heading[1]!.length, inline: parseInline(heading[2]!) })
      continue
    }
    if (/^\s*(-{4,}|_{4,}|\*{4,})\s*$/.test(line)) {
      flush()
      blocks.push({ kind: 'rule' })
      continue
    }
    const item = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(line)
    if (item) {
      flush()
      const ordered = item[2] !== '-'
      const entry = { depth: Math.floor(item[1]!.length / 2), inline: parseInline(item[3]!) }
      const prev = blocks[blocks.length - 1]
      // Nested items follow their list whatever marker they use.
      if (prev?.kind === 'list' && (prev.ordered === ordered || entry.depth > 0))
        prev.items.push(entry)
      else blocks.push({ kind: 'list', ordered, items: [entry] })
      continue
    }
    const quote = /^>\s?(.*)$/.exec(line)
    if (quote) {
      flush()
      const prev = blocks[blocks.length - 1]
      if (prev?.kind === 'quote') prev.lines.push(parseInline(quote[1]!))
      else blocks.push({ kind: 'quote', lines: [parseInline(quote[1]!)] })
      continue
    }
    para.push(parseInline(line))
  }
  flush()
  return blocks
}
