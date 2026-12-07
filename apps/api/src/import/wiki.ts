/**
 * Jira wiki markup to our plain text with simple formatting. The raw text is always stored
 * beside the result, so this can be improved and the import run again.
 *
 * Nothing here trusts its input: the result is still text, and the app escapes it on display.
 */
export interface WikiOptions {
  /** Shown for `[~id]` mentions. Unknown people become "Former user". */
  personName?: (id: string) => string | undefined
}

const FENCE = '\u0000'

export function wikiToText(source: string | null | undefined, options: WikiOptions = {}): string {
  if (!source) return ''
  let text = source.replace(/_x000d_/gi, '').replace(/\r\n?/g, '\n')

  // Code and no-format blocks are kept exactly, out of reach of the rules below.
  const kept: string[] = []
  const keep = (body: string) => {
    kept.push('```\n' + body.replace(/^\n+|\n+$/g, '') + '\n```')
    return `${FENCE}${kept.length - 1}${FENCE}`
  }
  text = text.replace(/\{code(?::[^}]*)?\}([\s\S]*?)\{code\}/g, (_m, body: string) => keep(body))
  text = text.replace(/\{noformat\}([\s\S]*?)\{noformat\}/g, (_m, body: string) => keep(body))

  text = text.replace(/\{quote\}([\s\S]*?)\{quote\}/g, (_m, body: string) =>
    body
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n'),
  )
  text = text.replace(/\{(?:color|panel|anchor)(?::[^}]*)?\}/g, '')

  // Mentions become a plain name, never a link to a real person.
  text = text.replace(/\[~(?:accountid:)?([^\]\n]{1,120})\]/g, (_m, id: string) => {
    return (
      options.personName?.(id) ??
      (/^[\w.-]+@/.test(id) || /^[0-9a-f:-]{12,}$/i.test(id) ? 'Former user' : id)
    )
  })

  // Links: [text|url], [+url+|text] leftovers, [url].
  text = text.replace(/\[\+?([^\]|\n]+?)\+?\|([^\]\n]+?)\]/g, (_m, a: string, b: string) => {
    const [label, url] =
      /^(https?:|mailto:)/i.test(a.trim()) && !/^(https?:|mailto:)/i.test(b.trim())
        ? [b, a]
        : [a, b]
    const link = url.split('|')[0]!.trim()
    return label.trim() === link ? link : `[${label.trim()}](${link})`
  })
  text = text.replace(/\[(https?:\/\/[^\]\s|]+)\]/g, '$1')
  text = text.replace(/(https?:\/\/\S+?)\+(?=\s|$)/g, '$1')

  // Images and files embedded by name.
  text = text.replace(/!([^!|\n]+?)(?:\|[^!\n]*)?!/g, (_m, name: string) =>
    /^\S.*\.\w{2,5}$/.test(name) || /^https?:/i.test(name) ? `(image: ${name})` : `!${name}!`,
  )

  const lines = text.split('\n').map((line) => {
    const heading = /^h([1-6])\.\s+(.*)$/.exec(line)
    if (heading) return `${'#'.repeat(Number(heading[1]))} ${heading[2]}`
    const bullet = /^([*#-]+)\s+(.*)$/.exec(line)
    if (bullet && !/^-{2,}$/.test(bullet[1]!)) {
      const marks = bullet[1]!
      const indent = '  '.repeat(marks.length - 1)
      return `${indent}${marks.endsWith('#') ? '1.' : '-'} ${bullet[2]}`
    }
    if (/^\|\|.*\|\|\s*$/.test(line))
      return line
        .replace(/^\|\||\|\|\s*$/g, '')
        .split('||')
        .map((cell) => cell.trim())
        .join(' | ')
    if (/^\|.*\|\s*$/.test(line))
      return line
        .replace(/^\||\|\s*$/g, '')
        .split('|')
        .map((cell) => cell.trim())
        .join(' | ')
    if (/^bq\.\s+/.test(line)) return `> ${line.replace(/^bq\.\s+/, '')}`
    return line
  })
  text = lines.join('\n')

  // Inline styles. Jira's *bold* is our **bold**; _italic_ stays as it is.
  text = text.replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=$|[\s).,;:!?])/gm, '$1**$2**')
  text = text.replace(/\{\{([^}\n]+)\}\}/g, '`$1`')

  text = text.replace(
    new RegExp(`${FENCE}(\\d+)${FENCE}`, 'g'),
    (_m, n: string) => kept[Number(n)] ?? '',
  )
  return text.replace(/\n{3,}/g, '\n\n').trim()
}
