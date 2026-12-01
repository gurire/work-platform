# Commitments: next step, waiting-on, freshness and decisions

**Status: APPROVED by the owner on 1 December 2026.** Drafted by Claude the same day.

Reference: SPEC-COMMIT-001. Builds on `specs/data-model.md` (SPEC-MODEL-001).

## 1. Why

A board shows where an item is, not what happens to it next or who is holding it up. These four
additions make that visible without adding required fields.

## 2. Rules

**Next step**

1. An item may have one next step: free text, up to 200 characters. It is optional.
2. Anyone who can edit the item can set or clear it.

**Waiting on**

3. An item may be waiting on one person. That person cannot be the item's owner.
4. Setting it records when the wait started and puts a "waiting on you" entry in that person's
   inbox. Clearing it removes the start time.
5. "Waiting on me" lists open items waiting on the reader, oldest wait first, and only from teams
   the reader can see.

**Finishing**

6. When an item enters a Done stage (completed or cancelled), its next step and waiting-on are
   cleared.

**Freshness**

7. An item's status counts as confirmed when it last changed stage, when its next step or
   waiting-on was last set, or when someone pressed "Still accurate", whichever is latest.
8. A status confirmed in the last 7 days is fresh; older is stale. Finished items are neither.
9. The item page always shows the mark. Boards and lists show it only for stale items in a Doing
   or Review stage, so unstarted work is not flagged.
10. "Still accurate" needs edit rights on the item and is written to the audit log.

**Decisions**

11. A decision is recorded on an item: what was decided (up to 200 characters), an optional reason
    (up to 2,000), who decided, and the date. It is not required anywhere.
12. Recording or removing one needs edit rights on the item. Removal is a soft delete.
13. A project's Decisions view lists the decisions on its items, newest first, from teams the
    reader can see.

## 3. Left for later

Not decided; until they are, the rules above stand as written.

- Whether the 7-day window should be a team setting.
- Whether a person being waited on should get a reminder after some days.
- Whether a decision can be edited after it is recorded. Today it can only be removed and
  recorded again.
