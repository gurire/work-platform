import { describe, expect, it } from 'vitest'
import { shortUrl } from '../src/url.js'

describe('shortUrl', () => {
  it('drops the scheme and leaves short addresses alone', () => {
    expect(shortUrl('https://example.org/a/b/')).toBe('example.org/a/b')
  })

  it('cuts the middle and keeps the site and the end', () => {
    const got = shortUrl('https://github.com/gurire/work-platform/pull/43/files/long-file-name.ts')
    expect(got.startsWith('github.com/…/')).toBe(true)
    expect(got.endsWith('long-file-name.ts')).toBe(true)
    expect(got.length).toBeLessThanOrEqual(42)
  })

  it('copes with a very long host or no path', () => {
    const got = shortUrl(`https://${'a'.repeat(60)}.example.org`, 30)
    expect(got).toContain('…')
    expect(got.length).toBeLessThanOrEqual(30)
  })
})
