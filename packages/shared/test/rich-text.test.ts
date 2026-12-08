import { describe, expect, it } from 'vitest'
import { parseInline, parseRichText } from '../src/rich-text.js'

describe('rich text', () => {
  it('finds bold, italic, code, links and mentions inside a line', () => {
    expect(parseInline('A **bold** and _slanted_ `x = 1` word')).toEqual([
      { kind: 'text', text: 'A ' },
      { kind: 'bold', text: 'bold' },
      { kind: 'text', text: ' and ' },
      { kind: 'italic', text: 'slanted' },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: 'x = 1' },
      { kind: 'text', text: ' word' },
    ])
    expect(
      parseInline('See [the page](https://example.test/a) or https://example.test/b.'),
    ).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'the page', url: 'https://example.test/a' },
      { kind: 'text', text: ' or ' },
      { kind: 'link', text: 'https://example.test/b', url: 'https://example.test/b' },
      { kind: 'text', text: '.' },
    ])
    expect(parseInline('Ask @[Ann Example](user-1) today')).toEqual([
      { kind: 'text', text: 'Ask ' },
      { kind: 'mention', name: 'Ann Example', userId: 'user-1' },
      { kind: 'text', text: ' today' },
    ])
  })

  it('keeps a link only when it is a web or mail address', () => {
    expect(parseInline('[click](javascript:alert(1))')).toEqual([
      { kind: 'text', text: '[click](javascript:alert(1))' },
    ])
    expect(parseInline('[mail](mailto:a@example.test)')).toEqual([
      { kind: 'link', text: 'mail', url: 'mailto:a@example.test' },
    ])
    // Underscores inside words and addresses are not italics.
    expect(parseInline('snake_case_name and https://example.test/a_b_c')).toEqual([
      { kind: 'text', text: 'snake_case_name and ' },
      { kind: 'link', text: 'https://example.test/a_b_c', url: 'https://example.test/a_b_c' },
    ])
  })

  it('splits text into headings, paragraphs, lists, quotes, code and rules', () => {
    const blocks = parseRichText(
      '## Title\n\nFirst line\nsecond line\n\n- one\n  - nested\n- two\n\n1. first\n2. second\n\n> quoted\n> more\n\n```\na **b** c\n```\n\n----\nlast',
    )
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'para',
      'list',
      'list',
      'quote',
      'code',
      'rule',
      'para',
    ])
    expect(blocks[0]).toMatchObject({ level: 2, inline: [{ kind: 'text', text: 'Title' }] })
    expect(blocks[1]).toMatchObject({
      lines: [[{ text: 'First line' }], [{ text: 'second line' }]],
    })
    expect(blocks[2]).toMatchObject({
      ordered: false,
      items: [{ depth: 0 }, { depth: 1 }, { depth: 0 }],
    })
    expect(blocks[3]).toMatchObject({ ordered: true, items: [{ depth: 0 }, { depth: 0 }] })
    expect(blocks[4]).toMatchObject({ lines: [[{ text: 'quoted' }], [{ text: 'more' }]] })
    // Code is kept exactly; nothing inside it is read as formatting.
    expect(blocks[5]).toEqual({ kind: 'code', text: 'a **b** c' })
  })

  it('treats markup-looking text as plain text', () => {
    expect(parseRichText('<script>alert(1)</script> {{7+7}}')).toEqual([
      { kind: 'para', lines: [[{ kind: 'text', text: '<script>alert(1)</script> {{7+7}}' }]] },
    ])
    expect(parseRichText('')).toEqual([])
    expect(parseRichText(null)).toEqual([])
  })
})
