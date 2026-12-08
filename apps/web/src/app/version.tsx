/** The version number in the top bar. Clicking it drops down a short note of what changed. */
import { useEffect, useRef, useState } from 'react'
import { CURRENT, RELEASES } from './releases'

export function VersionBadge() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const earlier = RELEASES.slice(1, 4)
  return (
    <span className="mx-version" ref={box}>
      <button
        type="button"
        className="mx-version-btn"
        aria-expanded={open}
        aria-controls="mx-version-notes"
        aria-label={`Version ${CURRENT.version}: what changed`}
        onClick={() => setOpen((o) => !o)}
      >
        v{CURRENT.version}
      </button>
      {open ? (
        <div
          className="mx-version-pop"
          id="mx-version-notes"
          role="region"
          aria-label="What changed"
        >
          <p className="mx-version-head">
            <strong>Version {CURRENT.version}</strong>
            {CURRENT.date ? <span className="md-meta">{CURRENT.date}</span> : null}
          </p>
          <ul>
            {CURRENT.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          {earlier.length ? (
            <details>
              <summary>Earlier versions</summary>
              {earlier.map((r) => (
                <div key={r.version}>
                  <p className="mx-version-head">
                    <strong>{r.version}</strong>
                    {r.date ? <span className="md-meta">{r.date}</span> : null}
                  </p>
                  <ul>
                    {r.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
          ) : null}
        </div>
      ) : null}
    </span>
  )
}
