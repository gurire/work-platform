/**
 * Draws text with simple formatting (packages/shared rich-text): headings, lists, quotes, code,
 * bold, italic, links and mentions. Every piece is drawn as text; nothing is inserted as markup.
 */
import type { ReactNode } from 'react'
import { parseRichText, type RichInline } from '@wm/shared'

function Inline({ parts }: { parts: RichInline[] }) {
  return (
    <>
      {parts.map((p, i): ReactNode => {
        switch (p.kind) {
          case 'bold':
            return <strong key={i}>{p.text}</strong>
          case 'italic':
            return <em key={i}>{p.text}</em>
          case 'code':
            return (
              <code key={i} className="mx-rich-code">
                {p.text}
              </code>
            )
          case 'link':
            return (
              <a key={i} href={p.url} target="_blank" rel="noreferrer noopener">
                {p.text}
              </a>
            )
          case 'mention':
            return (
              <span key={i} className="mx-mention">
                @{p.name}
              </span>
            )
          default:
            return <span key={i}>{p.text}</span>
        }
      })}
    </>
  )
}

function Lines({ lines }: { lines: RichInline[][] }) {
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {i > 0 ? <br /> : null}
          <Inline parts={line} />
        </span>
      ))}
    </>
  )
}

export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = parseRichText(text)
  return (
    <div className={`mx-rich${className ? ` ${className}` : ''}`}>
      {blocks.map((b, i): ReactNode => {
        switch (b.kind) {
          case 'heading':
            return (
              <p
                key={i}
                className="mx-rich-heading"
                role="heading"
                aria-level={Math.min(6, b.level + 2)}
              >
                <Inline parts={b.inline} />
              </p>
            )
          case 'list': {
            const List = b.ordered ? 'ol' : 'ul'
            return (
              <List key={i} className="mx-rich-list">
                {b.items.map((item, n) => (
                  <li key={n} style={item.depth > 0 ? { marginLeft: item.depth * 18 } : undefined}>
                    <Inline parts={item.inline} />
                  </li>
                ))}
              </List>
            )
          }
          case 'quote':
            return (
              <blockquote key={i} className="mx-rich-quote">
                <Lines lines={b.lines} />
              </blockquote>
            )
          case 'code':
            return (
              <pre key={i} className="mx-rich-pre">
                {b.text}
              </pre>
            )
          case 'rule':
            return <hr key={i} className="mx-rich-rule" />
          default:
            return (
              <p key={i}>
                <Lines lines={b.lines} />
              </p>
            )
        }
      })}
    </div>
  )
}
