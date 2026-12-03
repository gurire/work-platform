/**
 * Pictures attached to an item: small previews, and a full-size viewer that steps through them.
 * The files are fetched with the reader's sign-in and shown from memory; the API still serves
 * every file as a download, so nothing attached can run as a page.
 */
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { IconButton } from '../design/components'
import { workApi, type Attachment } from './core-api'

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/** Larger pictures are listed but not previewed, so opening an item stays quick. */
const PREVIEW_BYTES = 8 * 1024 * 1024

export function isPicture(a: Attachment): boolean {
  return PICTURE_TYPES.includes(a.contentType) && a.size <= PREVIEW_BYTES
}

function usePicture(attachment: Attachment | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setUrl(null)
    if (attachment) {
      workApi.pictureUrl(attachment).then(
        (u) => live && setUrl(u),
        () => live && setUrl(null),
      )
    }
    return () => {
      live = false
    }
  }, [attachment?.id])
  return url
}

function Thumb({ attachment, onOpen }: { attachment: Attachment; onOpen: () => void }) {
  const url = usePicture(attachment)
  return (
    <button
      type="button"
      className="mx-thumb"
      aria-label={`Open ${attachment.name}`}
      title={attachment.name}
      onClick={onOpen}
    >
      {url ? <img src={url} alt="" loading="lazy" /> : <span className="md-skeleton" />}
    </button>
  )
}

function Lightbox({
  pictures,
  index,
  onIndex,
  onClose,
}: {
  pictures: Attachment[]
  index: number
  onIndex: (index: number) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const current = pictures[index]
  const url = usePicture(current)
  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal?.()
  }, [])
  if (!current) return null
  const step = (by: 1 | -1) => onIndex((index + by + pictures.length) % pictures.length)
  return (
    <dialog
      ref={ref}
      className="mx-lightbox"
      aria-label={`${current.name}, picture ${index + 1} of ${pictures.length}`}
      onClose={onClose}
      onCancel={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (pictures.length < 2) return
        if (e.key === 'ArrowRight') step(1)
        if (e.key === 'ArrowLeft') step(-1)
      }}
    >
      <div className="mx-lightbox-bar">
        <span className="mx-clip md-strong">{current.name}</span>
        <span className="md-meta mx-tnum">
          {index + 1} of {pictures.length}
        </span>
        <span className="mx-lightbox-actions">
          <IconButton label="Download" onClick={() => void workApi.download(current)}>
            <Download size={16} />
          </IconButton>
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </span>
      </div>
      <div className="mx-lightbox-stage">
        {pictures.length > 1 ? (
          <IconButton label="Previous picture" onClick={() => step(-1)}>
            <ChevronLeft size={18} />
          </IconButton>
        ) : null}
        {url ? (
          <img className="mx-lightbox-img" src={url} alt={current.name} />
        ) : (
          <span className="md-meta">Loading…</span>
        )}
        {pictures.length > 1 ? (
          <IconButton label="Next picture" onClick={() => step(1)}>
            <ChevronRight size={18} />
          </IconButton>
        ) : null}
      </div>
    </dialog>
  )
}

/** A row of previews for the pictures among an item's files. */
export function Thumbs({ attachments }: { attachments: Attachment[] }) {
  const pictures = attachments.filter(isPicture)
  const [open, setOpen] = useState<number | null>(null)
  if (pictures.length === 0) return null
  return (
    <>
      <div className="mx-thumbs" role="group" aria-label="Pictures">
        {pictures.map((a, i) => (
          <Thumb key={a.id} attachment={a} onOpen={() => setOpen(i)} />
        ))}
      </div>
      {open !== null ? (
        <Lightbox
          pictures={pictures}
          index={Math.min(open, pictures.length - 1)}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  )
}
