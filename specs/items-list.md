# Items list

**Status: DRAFT. Written by Claude on 3 Dec 2026 from the Jira Viewer notes; not yet approved by a person.**

One list of every item the reader can see, across teams, that can be filtered, sorted, searched
and shared as a link.

## Rules

1. **The address is the state.** Every filter, the sort and the page number live in the query
   string of `#/m/items`. Opening the same address shows the same view. Defaults are left out of
   the address, and the parts are always written in the same order.
2. **Permissions first.** The list only ever contains items from teams the reader may view. A
   private team's items are not counted in any number on the page, and a pasted key from such a
   team is reported as "not found", the same as a key that does not exist.
3. **Filters.** Team, status type, owner, priority, project and label take several values; an
   item matches when it has any of them. Owner and project also offer "none". Other filters:
   due (overdue, next 7 days, no date, or a date range), created (date range), has files, has
   comments, waiting (on me, on anyone), status not confirmed in 7 days, and a pasted list of
   item keys (at most 500).
4. **Overdue and due-this-week mean open work.** A done item is never overdue.
5. **Search** matches the key, title and description, ignoring case. `%` and `_` typed by a
   person are ordinary characters.
6. **Counts tell the truth about the next click.** The status strip shows how many items each
   status type would give with every other filter applied. Each filter's options show their
   counts the same way: with every filter applied except that filter itself.
7. **Sorting.** By created (default, newest first), updated, due, key, title, priority, owner or
   team. Keys sort by team and then by number (`WEB-2` before `WEB-10`). Items with no due date
   go last in both directions.
8. **Pages** hold 50 items. Asking for a page past the end gives the last page.
9. **Keyboard.** `/` moves to the search box. `j` and `k` open the next and previous item, and
   carry on across pages. The open item shows its place ("7 of 80"). Keys do nothing while the
   person is typing.
10. **The status strip is a filter.** Clicking a status type on the Items page toggles it. On a
    project page it opens the Items list filtered to that project and status type.

## Fields on items

11. **Field values are edited on the item,** under the built-in properties, with an editor that
    fits the type (text, number, date, pick one, pick many, person, link). An item shows the
    fields its own team has switched on. A value that does not fit the type is refused, and so
    is a value for a field the team does not have or has switched off (its stored value stays,
    data model rule 18). Every change is written to the audit log with the old and new value.
12. **Fields are filters.** The Items list offers one filter per field switched on in the teams
    the reader can see: pick and person fields tick values (with counts, rule 6, and "no value");
    number and date fields take a range; text and link fields take text to look for. A field of a
    team the reader cannot see cannot be filtered on.
13. **Fields can be columns.** Any of those fields can be shown as an extra column; the choice is
    in the address like the filters.
14. **One key, one field.** When two teams use the same field key with the same type, the list
    treats them as one field and offers both teams' options. With different types, the first
    (library, then by position) is used and the other is left out of the list's filters.
15. **Fields look like fields.** Field filters, columns and values use their own colour so they
    are never mistaken for built-in properties. Links are shortened in the middle, keeping the
    site and the end of the path; the full address is the tooltip.

## Open questions

- Sub-items appear in the list as rows of their own. Should there be a "top-level only" filter?
- Rule 14 merges fields by key. Should team fields with the same name stay separate instead?
- Should the last-used filters be remembered per person, or does the list always open clean?
  (Saved views, planned next, may make this unnecessary.)
