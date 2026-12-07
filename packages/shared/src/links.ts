/**
 * Typed links between items (specs/items-list.md, DRAFT). A link is stored once, from one item
 * to another; the other item shows the same link read backwards.
 */
export const LINK_KINDS = [
  'relates_to',
  'duplicate_of',
  'split_into',
  'merged_into',
  'blocks',
] as const
export type LinkKind = (typeof LINK_KINDS)[number]

/** How a link reads from the item it starts at, and from the item it points to. */
export const LINK_LABEL: Record<LinkKind, { out: string; in: string }> = {
  relates_to: { out: 'Relates to', in: 'Relates to' },
  duplicate_of: { out: 'Duplicate of', in: 'Duplicated by' },
  split_into: { out: 'Split into', in: 'Split from' },
  merged_into: { out: 'Merged into', in: 'Merged from' },
  blocks: { out: 'Blocks', in: 'Blocked by' },
}

/** "Relates to" means the same both ways, so one link in either direction is enough. */
export const SYMMETRIC_LINKS: readonly LinkKind[] = ['relates_to']

export const LINK_LIMITS = { perItem: 50 } as const
export const SAVED_VIEW_LIMITS = { perPerson: 50, name: 60 } as const
export const BULK_LIMIT = 200
/** "Export this view" stops at this many rows and says so. */
export const VIEW_EXPORT_ROWS = 5000
