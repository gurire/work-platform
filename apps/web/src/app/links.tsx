/**
 * Typed links on an item (specs/items-list.md, DRAFT): relates to, duplicate of, split into,
 * merged into. The item at the other end shows the same link read backwards.
 */
import { X } from 'lucide-react'
import { useState } from 'react'
import { LINK_KINDS, LINK_LABEL, type LinkKind } from '@wm/shared'
import { Button, IconButton, StatusTag } from '../design/components'
import { linksApi, type CoreItem } from './core-api'
import { useLoad } from './data'
import { hrefFor } from './routes'

export function LinksPanel({ item }: { item: CoreItem }) {
  const loaded = useLoad(() => linksApi.list(item.id), `links:${item.id}`)
  const [kind, setKind] = useState<LinkKind>('relates_to')
  const [to, setTo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const data = loaded.data
  if (!data) return null
  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      loaded.reload()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  // Nothing to show and nothing the reader may add: leave the section out.
  if (data.links.length === 0 && data.hidden === 0 && !data.canEdit) return null
  return (
    <section className="mx-subitems" aria-label="Links">
      <h3 className="mx-h3">Links · {data.links.length + data.hidden}</h3>
      {data.links.map((link) => (
        <div key={link.id} className="mx-link-row">
          <span className="md-meta mx-link-kind">{link.label}</span>
          <a className="mx-mono" href={hrefFor({ page: 'item', key: link.item.key })}>
            {link.item.key}
          </a>
          <span className="mx-grow mx-clip" title={link.item.title}>
            {link.item.title}
          </span>
          <StatusTag type={link.item.stageType} />
          {data.canEdit ? (
            <IconButton
              small
              label={`Remove the link to ${link.item.key}`}
              onClick={() => void act(() => linksApi.remove(link.id))}
            >
              <X size={14} />
            </IconButton>
          ) : null}
        </div>
      ))}
      {data.hidden > 0 ? (
        <span className="md-meta">
          {data.hidden} more in {data.hidden === 1 ? 'a team' : 'teams'} you cannot see.
        </span>
      ) : null}
      {data.canEdit ? (
        <form
          className="mx-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!to.trim()) return
            void act(() => linksApi.add(item.id, kind, to.trim())).then((ok) => ok && setTo(''))
          }}
        >
          <select
            className="md-select mx-select-inline"
            aria-label="Kind of link"
            value={kind}
            onChange={(e) => setKind(e.target.value as LinkKind)}
          >
            {LINK_KINDS.map((k) => (
              <option key={k} value={k}>
                {LINK_LABEL[k].out}
              </option>
            ))}
          </select>
          <input
            className="md-input mx-select-inline mx-link-key"
            placeholder="Item key, like DATA-12"
            aria-label="Item to link to"
            value={to}
            maxLength={64}
            onChange={(e) => setTo(e.target.value)}
          />
          <Button size="s" type="submit" disabled={!to.trim()}>
            Add link
          </Button>
        </form>
      ) : null}
      {error ? <span className="md-field-error">{error}</span> : null}
    </section>
  )
}
