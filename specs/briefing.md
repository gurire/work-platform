# Weekly briefing and capacity check

**Status: DRAFT, written by Claude on 1 December 2026. Not approved. The owner approves or changes it.**

Reference: SPEC-BRIEF-001. Builds on `specs/data-model.md` and `specs/commitments.md`.

## 1. Why

A status report should not be typed by hand from a board. The briefing is worked out from the
items, so it is always current and costs nobody any time. The capacity check warns when a due
date lands in a week that is already full.

## 2. Weekly briefing

1. A briefing covers one project or one team and looks back 7 days from today (India time).
2. A reader only sees items from teams they can see. A private team is left out of a project's
   briefing for everyone else, and its own briefing does not exist for them.
3. It reports:
   - **Finished**: items that entered a completed Done stage in the period.
   - **Moved forward**: open items that entered a Doing or Review stage in the period.
   - **Added**: items created in the period (count only).
   - **Overdue**: open items past their due date, most overdue first.
   - **Due in the next 7 days**: open items due from today to 7 days ahead.
   - **Needs attention**: items waiting on someone for more than 3 days, and items in Doing or
     Review whose status has not been confirmed for 7 days.
   - **Decisions**: decisions recorded in the period.
4. Its status line is **At risk** when anything is overdue, **Needs attention** when nothing is
   overdue but something is stale or has waited more than 3 days, otherwise **On track**.
5. Each list shows at most 15 items; the counts are always complete.
6. "Copy as text" gives the same content as plain text for an email or a chat message.
7. Nothing is stored and nothing is sent: the briefing is worked out each time it is opened.

## 3. Capacity check

8. An open item with an owner and a due date shows the owner's planned load for the week it is
   due: the sum of estimates of that person's open items due that week.
9. It counts the same way as the Workload view: weeks start on Monday (India time), late items
   count in the current week, and the capacity is that of the person's first team by name.
10. When the load is above capacity the note becomes a warning and says by how much. It never
    blocks saving.

## 4. Open questions

- Should "At risk" need more than one overdue item, or a share of the open items?
- Should the briefing be emailed or posted every Monday once email or chat is connected?
- Should the capacity check also warn when the estimate is missing?
