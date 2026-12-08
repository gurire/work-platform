<h1 align="center">Imports</h1>
<p align="center">What an import from another tool may add, and the rules imported things follow</p>

<table>
  <tr><td valign="middle"><b>Date</b></td><td valign="middle">7 Dec 2026</td></tr>
  <tr><td valign="middle"><b>Reference</b></td><td valign="middle">SPEC-IMPORT-001</td></tr>
  <tr><td valign="middle"><b>Subject</b></td><td valign="middle">Placeholder people, former keys, read-only history and time logs, external references, batches</td></tr>
</table>

**Status: DRAFT.** Written from `docs/import-plan.md`, which the owner approved on 7 December 2026. Rules 1 and 2 change what `specs/data-model.md` says; that spec is approved and has not been edited, so the owner should fold them in or reject them.

---

## 1. Rules

1. **Team keys may contain digits after the first letter** (2 to 6 characters), so an imported
   team keeps its key. `data-model.md` says "2–6 capital letters".
2. **A placeholder person is a name, not an account.** It has no email address and no sign-in,
   is never invited, cannot be made owner of anything new, and is left out of pickers, mention
   lists and People & teams. It appears only where imported things name it. `data-model.md` says
   a person is "someone who can sign in".
3. **Imported items keep their keys, authors and times.** Created, updated and resolved times are
   the source's, in UTC. The team's next number starts above the highest imported number.
4. **A former key opens the item.** An item may have earlier keys; opening or searching one finds
   the item under its current key. A former key is never given to a new item.
5. **Imported comments and history are read-only.** A comment that came from the source can be
   neither edited nor deleted by anyone; new comments can be added beside it. Imported history shows under Activity with its original author and time,
   marked as imported, and can be neither edited nor deleted on its own.
6. **Imported time logs are read-only**, in whole minutes.
7. **The raw text is kept.** Descriptions and comments are stored as the source wrote them, beside
   the converted text the app shows.
8. **An external reference is a link, nothing more.** The other tool is never called.
9. **An import sends nothing.** No email, no invitation, no inbox entry, no pop-up.
10. **Every import is a batch.** Running the same bundle again changes nothing. A batch can be
    removed; if its items were changed in the app since, removal must be forced.
11. **Only an org admin may run or remove an import.** Today that means running the command on
    the server or a development machine; there is no screen for it.
12. **New uploads stay at 25 MB.** Imported files may be larger.

## 2. Tests that prove it

`apps/api/test/import.test.ts`, against a made-up bundle: rules 3 to 10 and 12. Rules 1, 2 and 11
are covered where the app enforces them (`admin.test.ts` for team keys).

## 3. Open questions

1. Matching a placeholder to a real account later (merging the two) is not designed.
2. Fields cannot be private, so one imported field marked internal was left out.
