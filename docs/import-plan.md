<h1 align="center">Import Plan: NP, NDAP and ND2</h1>
<p align="center">Step 0 of the import brief: mapping, schema changes, known problems and importer design</p>

<table>
  <tr><td valign="middle"><b>Date</b></td><td valign="middle">7 Dec 2026</td></tr>
  <tr><td valign="middle"><b>Reference</b></td><td valign="middle">WP-IMPORT-001</td></tr>
  <tr><td valign="middle"><b>Subject</b></td><td valign="middle">How the Jira import bundle (schema version 1) maps to the Work Platform, what has to change first, and how the import will run</td></tr>
</table>

**Status: APPROVED by the owner on 7 December 2026**, with every proposal in section 8 accepted
as written. The importer is in `apps/api/src/import/`; how to run it is in `docs/setup/jira-import.md`. No
ticket content appears in this file; it names bundle files, field names, status names and counts
only.

---

## 1. What this plan is based on

<table>
  <tr><th valign="middle">Source</th><th valign="middle">Read?</th></tr>
  <tr><td valign="middle"><code>Import_Brief_NP_NDAP_ND2.md</code> and <code>Work_Management_Tool_Context.md</code></td><td valign="middle">In full</td></tr>
  <tr><td valign="middle">Bundle <code>README.md</code>, <code>manifest.json</code>, <code>problems.json</code>, <code>projects.json</code></td><td valign="middle">In full</td></tr>
  <tr><td valign="middle">Bundle <code>tickets.jsonl</code>, <code>comments.jsonl</code>, <code>history.jsonl</code>, <code>worklogs.jsonl</code>, <code>attachments.jsonl</code>, <code>people.json</code>, <code>files/</code></td><td valign="middle"><b>Not opened.</b> The format is taken from the README. Facts that need the records (distinct priorities and link relations, text lengths, file sizes, nesting depth) come from the dry run (section 6)</td></tr>
  <tr><td valign="middle"><code>Import_Bundle_private/</code></td><td valign="middle">Not opened, and the importer has no option that reads it</td></tr>
  <tr><td valign="middle">Our model</td><td valign="middle"><code>apps/api/src/db/migrations.ts</code> (0001–0016), <code>specs/data-model.md</code>, <code>packages/shared</code>, <code>apps/api/src/files.ts</code></td></tr>
</table>

Acceptance targets, from `manifest.json`:

<table>
  <tr><th valign="middle"></th><th valign="middle">NP</th><th valign="middle">NDAP</th><th valign="middle">ND2</th></tr>
  <tr><td valign="middle">Tickets</td><td valign="middle" align="center">374</td><td valign="middle" align="center">2,142</td><td valign="middle" align="center">498</td></tr>
  <tr><td valign="middle">Comments</td><td valign="middle" align="center">909 + 7 restored</td><td valign="middle" align="center">3,493</td><td valign="middle" align="center">466</td></tr>
  <tr><td valign="middle">History entries / field changes</td><td valign="middle" align="center">1,823 / 4,659</td><td valign="middle" align="center">16,124 / 33,255</td><td valign="middle" align="center">6,333 / 11,867</td></tr>
  <tr><td valign="middle">Worklogs</td><td valign="middle" align="center">0</td><td valign="middle" align="center">254</td><td valign="middle" align="center">0</td></tr>
  <tr><td valign="middle">Attachments</td><td valign="middle" align="center">522</td><td valign="middle" align="center">1,289</td><td valign="middle" align="center">23</td></tr>
</table>

People: 250, of whom 44 are former. Attachment bytes: 276,624,259.

## 2. The main mapping decision

**A Jira project becomes a Work Platform team, not a Work Platform project.** In our model the
team owns the key prefix, the stages (workflow) and the team's own fields, which is exactly what
a Jira project carried. Our "project" is an optional grouping across teams and is not needed for
the import. So the import creates three teams with keys `NP`, `NDAP` and `ND2`, and every
ticket key stays exactly as it is.

## 3. How each bundle file and field maps

### 3.1 `projects.json`

<table>
  <tr><th valign="middle">Bundle</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>key</code>, <code>name</code></td><td valign="middle"><code>teams.key</code>, <code>teams.name</code></td><td valign="middle">The team-key rule today is 2–6 letters; <code>ND2</code> has a digit (section 4, change 1)</td></tr>
  <tr><td valign="middle"><code>workflow[].status</code></td><td valign="middle"><code>stages.name</code>; <code>stages.key</code> is a slug of the name</td><td valign="middle">The six default stages a new team gets are removed for these three teams in the same transaction</td></tr>
  <tr><td valign="middle"><code>workflow[].category</code></td><td valign="middle"><code>stages.stage_type</code>, <code>stages.done_outcome</code>, and the older <code>stages.category</code></td><td valign="middle">Proposed types are in section 3.2; they differ from the bundle in places</td></tr>
  <tr><td valign="middle"><code>workflow[].order</code></td><td valign="middle"><code>stages.position</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>workflow[].tickets</code></td><td valign="middle">Not stored</td><td valign="middle">Used by the acceptance check</td></tr>
  <tr><td valign="middle"><code>customFields[]</code></td><td valign="middle"><code>field_defs</code> rows owned by the team</td><td valign="middle">Type map below. Key is a slug of the name (letters, digits, underscores, at most 40). Label is the Jira name, trimmed</td></tr>
  <tr><td valign="middle"><code>customFields[].options</code></td><td valign="middle"><code>field_defs.options</code></td><td valign="middle">Largest set is 16; our limit is 100. Listed in the dry-run report for review before they are created</td></tr>
  <tr><td valign="middle"><code>nextNumber</code></td><td valign="middle"><code>teams.item_seq = nextNumber - 1</code></td><td valign="middle">Set last, and never lowered</td></tr>
</table>

Custom field types: `text` → short text; `longtext` → long text; `url` → link; `integer` and
`number` → number; `date` → date; `select` → pick one.

Fields the bundle defines: NP 2, NDAP 3, ND2 19 (our limit is 25 per team). ND2 includes
`Row-col Sorting`, and NDAP includes `Epic Status`; neither is in the brief (decision 6).

### 3.2 Proposed stages

Our stage types are Waiting, Doing, Review and Done (completed or cancelled). A team must have at
least one Waiting, one Doing and one Done stage, and new items start in the first Waiting stage.

<table>
  <tr><th valign="middle">Team</th><th valign="middle">Stage (in order)</th><th valign="middle">Bundle category</th><th valign="middle">Proposed type</th><th valign="middle">Why</th></tr>
  <tr><td valign="middle">NP</td><td valign="middle">Hold</td><td valign="middle">todo</td><td valign="middle">Waiting</td><td valign="middle"></td></tr>
  <tr><td valign="middle">NP</td><td valign="middle">UAT</td><td valign="middle">doing</td><td valign="middle">Doing</td><td valign="middle">Not Review: a Review stage expects reviewers and rounds, which imported items do not have</td></tr>
  <tr><td valign="middle">NP</td><td valign="middle">Done</td><td valign="middle">done</td><td valign="middle">Done, completed</td><td valign="middle"></td></tr>
  <tr><td valign="middle">NDAP</td><td valign="middle">On-Hold (NR)</td><td valign="middle">todo</td><td valign="middle">Waiting</td><td valign="middle"></td></tr>
  <tr><td valign="middle">NDAP</td><td valign="middle">In progress (new, empty)</td><td valign="middle"></td><td valign="middle">Doing</td><td valign="middle">A team needs a Doing stage; the bundle has none for NDAP</td></tr>
  <tr><td valign="middle">NDAP</td><td valign="middle">Done</td><td valign="middle">done</td><td valign="middle">Done, completed</td><td valign="middle"></td></tr>
  <tr><td valign="middle">NDAP</td><td valign="middle">Prod_NDAP</td><td valign="middle">done</td><td valign="middle">Done, completed</td><td valign="middle">Kept as its own stage, as the brief asks</td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Analysis</td><td valign="middle">todo</td><td valign="middle">Waiting</td><td valign="middle">First stage, so new datasets start here</td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Sourcing</td><td valign="middle">doing</td><td valign="middle">Doing</td><td valign="middle"></td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Processing</td><td valign="middle">todo</td><td valign="middle">Doing</td><td valign="middle">Pipeline step; the bundle's "todo" looks like a Jira leftover</td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Validation</td><td valign="middle">todo</td><td valign="middle">Doing</td><td valign="middle">Same</td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">PMU-Review</td><td valign="middle">done</td><td valign="middle">Done, completed</td><td valign="middle">As Jira had it</td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Hold</td><td valign="middle">todo</td><td valign="middle">Waiting</td><td valign="middle"></td></tr>
  <tr><td valign="middle">ND2</td><td valign="middle">Drop</td><td valign="middle">todo</td><td valign="middle">Done, cancelled</td><td valign="middle">Dropped datasets then stay out of progress counts</td></tr>
</table>

The bundle's NP workflow holds only the three statuses in use now. The brief also lists Backlog,
Review and In Progress, which appear in NP's history but hold no tickets (decision 3).

### 3.3 `people.json`

<table>
  <tr><th valign="middle">Bundle</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>id</code></td><td valign="middle"><code>import_refs</code> (source ID → our user ID)</td><td valign="middle">Our user ID is new; the bundle ID is the lookup key</td></tr>
  <tr><td valign="middle"><code>displayName</code></td><td valign="middle"><code>users.name</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>former</code></td><td valign="middle"><code>users.former</code> (new)</td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>group</code></td><td valign="middle"><code>users.source_group</code> (new)</td><td valign="middle">internal, external or none</td></tr>
  <tr><td valign="middle">(all)</td><td valign="middle"><code>users.kind = 'placeholder'</code> (new), <code>org_role = 'viewer'</code>, no email, no sign-in identity</td><td valign="middle">A placeholder cannot sign in, is never invited, and is left out of owner pickers, mention lists and the People & teams page. It shows as a name on imported things</td></tr>
</table>

One extra placeholder, "Jira import", is the actor where our schema needs one and the bundle has
none (for example who created a link).

### 3.4 `tickets.jsonl`

<table>
  <tr><th valign="middle">Bundle field</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>key</code></td><td valign="middle"><code>work_items.key</code></td><td valign="middle">Unchanged. Upsert key</td></tr>
  <tr><td valign="middle"><code>project</code></td><td valign="middle"><code>work_items.team_id</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>number</code></td><td valign="middle">Not stored</td><td valign="middle">Checked against the key</td></tr>
  <tr><td valign="middle"><code>type</code></td><td valign="middle"><code>work_items.kind</code></td><td valign="middle">Epic → epic, Story → story, Bug → bug, Task and Sub-task → task. The Jira name is kept in <code>imported.type</code></td></tr>
  <tr><td valign="middle"><code>summary</code></td><td valign="middle"><code>work_items.title</code></td><td valign="middle">Stored in full. Titles over our 200-character limit are counted in the dry run</td></tr>
  <tr><td valign="middle"><code>status</code></td><td valign="middle"><code>work_items.status_id</code> (stage key) and <code>status_category</code></td><td valign="middle">The current status, after the edit log</td></tr>
  <tr><td valign="middle"><code>statusCategory</code></td><td valign="middle">Not stored</td><td valign="middle">Our type comes from the stage (3.2)</td></tr>
  <tr><td valign="middle"><code>statusInJira</code></td><td valign="middle"><code>imported.statusInJira</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>priority</code></td><td valign="middle"><code>work_items.fields.priority</code> (0–4)</td><td valign="middle">Highest → urgent, High → high, Medium → medium, Low and Lowest → low, none → none. Jira name kept in <code>imported.priority</code>. The dry run lists the distinct values so the map can be checked</td></tr>
  <tr><td valign="middle"><code>resolution</code></td><td valign="middle"><code>imported.resolution</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>assigneeId</code></td><td valign="middle"><code>work_items.assignee_id</code></td><td valign="middle">Placeholder</td></tr>
  <tr><td valign="middle"><code>creatorId</code></td><td valign="middle"><code>work_items.created_by</code></td><td valign="middle">Placeholder</td></tr>
  <tr><td valign="middle"><code>reporterId</code></td><td valign="middle"><code>imported.reporterId</code></td><td valign="middle">Shown on the item as "Reporter"</td></tr>
  <tr><td valign="middle"><code>org</code></td><td valign="middle">Team field "Organisation"</td><td valign="middle">Pick one if there are at most 100 distinct values, otherwise short text</td></tr>
  <tr><td valign="middle"><code>created</code>, <code>updated</code></td><td valign="middle"><code>work_items.created_at</code>, <code>updated_at</code></td><td valign="middle">Written as given, in UTC. No trigger touches them</td></tr>
  <tr><td valign="middle"><code>resolved</code></td><td valign="middle"><code>imported.resolved</code>, and the start time of the item's current stage pass when it is in a Done stage</td><td valign="middle">So "done on" dates in dashboards are the Jira dates, not the import date</td></tr>
  <tr><td valign="middle"><code>due</code></td><td valign="middle"><code>work_items.due_on</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>parent</code></td><td valign="middle"><code>work_items.parent_id</code></td><td valign="middle">Set in a second pass, once every ticket of the team exists</td></tr>
  <tr><td valign="middle"><code>parentNotImported</code></td><td valign="middle"><code>imported.parentNotImported</code></td><td valign="middle">Shown as plain text, not a link</td></tr>
  <tr><td valign="middle"><code>labels[]</code></td><td valign="middle"><code>work_items.labels</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>formerKeys[]</code></td><td valign="middle"><code>item_key_aliases</code> (new)</td><td valign="middle">So an old NDPV key opens and finds the ticket</td></tr>
  <tr><td valign="middle"><code>watchers</code></td><td valign="middle"><code>imported.watchers</code></td><td valign="middle">A count only. Watchers are not built yet</td></tr>
  <tr><td valign="middle"><code>descriptionWiki</code></td><td valign="middle"><code>work_items.description_source</code> (new, raw) and <code>work_items.description</code> (converted)</td><td valign="middle">Section 3.9</td></tr>
  <tr><td valign="middle"><code>customFields{}</code></td><td valign="middle"><code>work_items.fields.&lt;field key&gt;</code></td><td valign="middle">Names matched ignoring case and surrounding spaces. A name not in <code>projects.json</code> is skipped and reported</td></tr>
  <tr><td valign="middle"><code>links[]</code></td><td valign="middle"><code>item_links</code></td><td valign="middle">Section 3.5</td></tr>
  <tr><td valign="middle"><code>external.userback{}</code></td><td valign="middle"><code>item_external_refs</code> (new)</td><td valign="middle">ID, URL, status, present, matched by. Shown as a link on the item. Userback is never called</td></tr>
  <tr><td valign="middle"><code>expected{}</code></td><td valign="middle">Not stored</td><td valign="middle">Used by the acceptance check</td></tr>
</table>

Each item also gets one `stage_history` row (its current stage pass), owned by the assignee. It
starts at `resolved` for Done stages, otherwise at the last status change in the ticket's history,
otherwise at `created`.

### 3.5 Links

Our link kinds today are relates to, duplicate of, split into and merged into.

<table>
  <tr><th valign="middle">Jira relation</th><th valign="middle">Goes to</th></tr>
  <tr><td valign="middle">relates to</td><td valign="middle">relates to</td></tr>
  <tr><td valign="middle">duplicates / is duplicated by</td><td valign="middle">duplicate of, pointing the right way</td></tr>
  <tr><td valign="middle">blocks / is blocked by</td><td valign="middle"><b>blocks</b> (new kind), pointing the right way</td></tr>
  <tr><td valign="middle">anything else (clones and so on)</td><td valign="middle">relates to, with the Jira relation name kept in <code>item_links.source_relation</code> (new)</td></tr>
</table>

Jira stores a link on both tickets; the importer writes it once. A link to a ticket that is not
imported is skipped and listed in the report. The dry run lists the distinct relation names.

### 3.6 `comments.jsonl`

<table>
  <tr><th valign="middle">Bundle field</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>id</code></td><td valign="middle"><code>import_refs</code></td><td valign="middle">Upsert key</td></tr>
  <tr><td valign="middle"><code>ticketKey</code></td><td valign="middle"><code>comments.item_id</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>authorId</code></td><td valign="middle"><code>comments.author_id</code></td><td valign="middle">Placeholder</td></tr>
  <tr><td valign="middle"><code>created</code></td><td valign="middle"><code>comments.created_at</code></td><td valign="middle">As given</td></tr>
  <tr><td valign="middle"><code>bodyWiki</code></td><td valign="middle"><code>comments.body_source</code> (new, raw) and <code>comments.body</code> (converted)</td><td valign="middle">Section 3.9</td></tr>
  <tr><td valign="middle"><code>edited</code></td><td valign="middle"><code>comments.edited_at</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>editedById</code></td><td valign="middle"><code>import_refs.meta</code></td><td valign="middle">We have no "edited by" column; kept for the record</td></tr>
  <tr><td valign="middle"><code>restored</code>, <code>restoredAt</code></td><td valign="middle">Body starts with "(Restored comment)"; <code>restoredAt</code> in <code>import_refs.meta</code></td><td valign="middle">Counted separately in the acceptance check</td></tr>
</table>

`comments.internal` stays false. Mentions become plain names, never our mention markup, so no
inbox entry can come from them.

### 3.7 `history.jsonl` and `worklogs.jsonl`

<table>
  <tr><th valign="middle">Bundle</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>history.id</code> + position of the change</td><td valign="middle"><code>import_refs</code></td><td valign="middle">Upsert key per change</td></tr>
  <tr><td valign="middle"><code>history.at</code>, <code>authorId</code></td><td valign="middle"><code>item_events.at</code>, <code>actor_id</code></td><td valign="middle">Original time and placeholder author</td></tr>
  <tr><td valign="middle"><code>history.changes[].field</code>, <code>from</code>, <code>to</code></td><td valign="middle"><code>item_events.field</code>, <code>before</code>, <code>after</code></td><td valign="middle">One row per change, as text. <code>item_events.source = 'jira'</code> (new) marks it read-only</td></tr>
  <tr><td valign="middle"><code>worklogs.*</code></td><td valign="middle"><code>item_worklogs</code> (new): item, author, started at, minutes, note</td><td valign="middle">Minutes are whole numbers (ADR 0004); seconds are divided by 60 and any remainder is reported</td></tr>
</table>

History is written straight into `item_events`. It is **not** replayed through the normal update
code, so it sends nothing and resets no dates. Status changes in history are not turned into stage
passes: time-in-stage and cycle-time charts will therefore know only each imported item's current
stage. Rebuilding passes from history is possible later if wanted.

### 3.8 `attachments.jsonl` and `files/`

<table>
  <tr><th valign="middle">Bundle field</th><th valign="middle">Goes to</th><th valign="middle">Notes</th></tr>
  <tr><td valign="middle"><code>id</code></td><td valign="middle"><code>attachments.id = 'jira-&lt;id&gt;'</code></td><td valign="middle">Upsert key</td></tr>
  <tr><td valign="middle"><code>ticketKey</code></td><td valign="middle"><code>attachments.item_id</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>name</code></td><td valign="middle"><code>attachments.name</code></td><td valign="middle">Names over 200 characters are shortened, keeping the extension, and reported</td></tr>
  <tr><td valign="middle"><code>mime</code></td><td valign="middle"><code>attachments.content_type</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>bytes</code></td><td valign="middle"><code>attachments.size_bytes</code></td><td valign="middle">Checked against the stored object after upload</td></tr>
  <tr><td valign="middle"><code>authorId</code>, <code>created</code></td><td valign="middle"><code>attachments.uploaded_by</code>, <code>created_at</code></td><td valign="middle"></td></tr>
  <tr><td valign="middle"><code>isImage</code></td><td valign="middle">Not stored</td><td valign="middle">We decide from the content type</td></tr>
  <tr><td valign="middle"><code>file</code></td><td valign="middle">Object <code>import/jira/&lt;TEAM&gt;/&lt;KEY&gt;/&lt;id&gt;/&lt;name&gt;</code> in the existing attachments bucket; the path goes in <code>attachments.storage_key</code></td><td valign="middle"></td></tr>
</table>

**No new AWS resource is needed.** The attachments bucket already exists in the project's Region
(ap-south-1), with Block Public Access on, encryption at rest, TLS only, versioning, and kept if
the stack is deleted. The bundle adds about 0.26 GB, under one US cent a month.

Two things differ from the brief today and are in the schema and code changes:

- our attachment limit is 25 MB and a database check enforces it;
- the API streams a file through the server after the permission check; it does not hand out
  signed links. The brief asks for short-lived signed links, which also suits a 1 GB server.

### 3.9 Wiki markup

A converter in `apps/api/src/import/wiki.ts` turns Jira wiki markup into our simple formatting
(bold, italic, lists, links, code): headings, tables as plain rows, quotes, `{code}`,
`[text|url]`, bare links, `!image!` as a reference to the attachment by name, and `[~name]` as a
plain name. It also cleans the export leftovers the context document lists (`_x000d_`, `[+url+|…]`,
trailing `+`). The raw text is always kept beside it, so the conversion can be improved and
re-run. Everything is escaped on display as it is today; nothing in a ticket is evaluated.

## 4. Schema changes

One migration, `0017_import`, expand only: new tables, new nullable columns and wider checks.
Nothing existing is removed or renamed.

<table>
  <tr><th valign="middle">#</th><th valign="middle">Change</th><th valign="middle">Why</th></tr>
  <tr><td valign="middle" align="center">1</td><td valign="middle">Team keys may contain digits after the first letter (API rule; no database change)</td><td valign="middle"><code>ND2</code></td></tr>
  <tr><td valign="middle" align="center">2</td><td valign="middle"><code>users.kind</code> ('person' by default, or 'placeholder'), <code>users.former</code>, <code>users.source_group</code></td><td valign="middle">Placeholder people</td></tr>
  <tr><td valign="middle" align="center">3</td><td valign="middle"><code>work_items.description_source</code> (raw text) and <code>work_items.imported</code> (JSON: Jira type, priority, resolution, resolved, status in Jira, reporter, watchers, parent not imported)</td><td valign="middle">Raw markup and facts with no home</td></tr>
  <tr><td valign="middle" align="center">4</td><td valign="middle">Raise the database limit on <code>work_items.description</code> from 20,000 to 200,000 characters. The limit for editing in the app stays 20,000</td><td valign="middle">Long Jira descriptions; the dry run counts them first</td></tr>
  <tr><td valign="middle" align="center">5</td><td valign="middle"><code>comments.body_source</code> (raw text)</td><td valign="middle">Raw markup</td></tr>
  <tr><td valign="middle" align="center">6</td><td valign="middle"><code>item_events.source</code></td><td valign="middle">Marks imported history read-only</td></tr>
  <tr><td valign="middle" align="center">7</td><td valign="middle"><code>item_links.kind</code> also allows 'blocks'; <code>item_links.source_relation</code></td><td valign="middle">Jira relations</td></tr>
  <tr><td valign="middle" align="center">8</td><td valign="middle">New table <code>item_key_aliases</code> (old key → item)</td><td valign="middle">Former keys</td></tr>
  <tr><td valign="middle" align="center">9</td><td valign="middle">New table <code>item_external_refs</code> (item, system, external ID, URL, status, present, matched by)</td><td valign="middle">Userback</td></tr>
  <tr><td valign="middle" align="center">10</td><td valign="middle">New table <code>item_worklogs</code></td><td valign="middle">NDAP time log</td></tr>
  <tr><td valign="middle" align="center">11</td><td valign="middle">New tables <code>import_batches</code> and <code>import_refs</code></td><td valign="middle">Batch ID and idempotent upserts (section 6)</td></tr>
  <tr><td valign="middle" align="center">12</td><td valign="middle">Raise the size check on <code>attachments.size_bytes</code>, <b>only if</b> the dry run finds files over 25 MB</td><td valign="middle">Large files</td></tr>
</table>

Code that changes with it, outside the importer:

- item lookup, search and the pasted-ID filter also resolve former keys;
- placeholder people are left out of pickers, mentions and People & teams;
- the item page shows a "From Jira" block (type, reporter, resolution, Userback link), a read-only
  Time log, and imported history under Activity;
- a link field whose value is not a web address shows as plain text (section 5);
- attachments download through a short-lived signed link, given only after the permission check.

Specs these touch are owned by you, so I will draft the amendments marked DRAFT rather than edit
approved text: `specs/data-model.md` (team key, placeholder people, former keys, worklogs,
external references) and `specs/permission-matrix.md` (who may run and remove an import: org
admins only).

## 5. How each item in `problems.json` is handled

<table>
  <tr><th valign="middle">Problem</th><th valign="middle">Count</th><th valign="middle">Handling</th></tr>
  <tr><td valign="middle">Parent not imported</td><td valign="middle">1 NP ticket, whose parent was deleted</td><td valign="middle"><code>parent_id</code> stays empty. The parent's key is kept in <code>imported.parentNotImported</code> and shown as plain text. Listed in the report. Not an error</td></tr>
  <tr><td valign="middle"><code>Source URL (Oldest Year)</code>: no URL found</td><td valign="middle">7 ND2 tickets</td><td valign="middle">The text is kept as the field's value, as the bundle has it. The field stays a link field; a value that is not a web address shows as plain text and does not block the import. Editing it later asks for a real address. Listed in the report</td></tr>
  <tr><td valign="middle"><code>Source URL (Latest Year)</code>: no URL found</td><td valign="middle">3 ND2 tickets</td><td valign="middle">Same</td></tr>
</table>

The README lists two more things to know, handled as follows:

<table>
  <tr><th valign="middle">README note</th><th valign="middle">Handling</th></tr>
  <tr><td valign="middle">Descriptions and comments are wiki markup</td><td valign="middle">Section 3.9: converted for display, raw kept</td></tr>
  <tr><td valign="middle">Many NP and NDAP descriptions, and their history, contain a reporter's email address</td><td valign="middle">Imported as they are; they are the record. They stay inside the database, visible only to signed-in people. They never go to logs, reports, error messages or test fixtures (section 6.5). Decision 7 if you would rather mask them</td></tr>
</table>

The dry run adds its own findings to the same report: unknown people or stage names, tickets whose
parent has a parent (we allow one level), over-long titles, descriptions and comments, files that
are missing, empty or over 25 MB, custom field names not in `projects.json`, and link relations
with no mapping.

## 6. How the importer is built

### 6.1 Where it lives

`apps/api/src/import/`, shipped inside the API image and run as a command, not as a screen:

<table>
  <tr><th valign="middle">Part</th><th valign="middle">Does</th></tr>
  <tr><td valign="middle"><code>bundle.ts</code></td><td valign="middle">Opens a bundle by path. Checks <code>schemaVersion</code> is 1 and every SHA-256 in the manifest. Reads <code>.jsonl</code> one line at a time, so memory stays flat on the small server</td></tr>
  <tr><td valign="middle"><code>map.ts</code></td><td valign="middle">Pure functions from one bundle record to our rows. This is where the tests concentrate</td></tr>
  <tr><td valign="middle"><code>wiki.ts</code></td><td valign="middle">The markup converter</td></tr>
  <tr><td valign="middle"><code>validate.ts</code></td><td valign="middle">Every check the dry run reports</td></tr>
  <tr><td valign="middle"><code>write.ts</code></td><td valign="middle">Upserts, one phase at a time, 200 records per transaction</td></tr>
  <tr><td valign="middle"><code>files.ts</code></td><td valign="middle">Copies attachment bytes and checks each size</td></tr>
  <tr><td valign="middle"><code>verify.ts</code></td><td valign="middle">The acceptance checks of the brief's section 7, as a report</td></tr>
  <tr><td valign="middle"><code>cli.ts</code></td><td valign="middle">The command and its modes</td></tr>
</table>

### 6.2 Modes

<table>
  <tr><th valign="middle">Mode</th><th valign="middle">Writes?</th><th valign="middle">Does</th></tr>
  <tr><td valign="middle"><code>--dry-run</code> (the default)</td><td valign="middle">A report file only</td><td valign="middle">Reads and validates the whole bundle, and prints what it would create, change and skip</td></tr>
  <tr><td valign="middle"><code>--apply</code></td><td valign="middle">Yes</td><td valign="middle">Must be asked for by name, with a batch ID. Refuses if the manifest check fails</td></tr>
  <tr><td valign="middle"><code>--verify</code></td><td valign="middle">A report file only</td><td valign="middle">Compares the database with the manifest and the bundle</td></tr>
  <tr><td valign="middle"><code>--remove-batch &lt;id&gt;</code></td><td valign="middle">Yes</td><td valign="middle">Removes everything one batch created</td></tr>
</table>

`--team NP` limits a run to one team, and `--phase` to one phase, so a failed run resumes where
it stopped.

### 6.3 Batch ID and idempotent upserts

- `import_batches` has one row per run: ID, source, bundle build time, manifest hash, mode, who
  ran it, start and end, counts.
- `import_refs` has one row per imported record: source (`jira`), kind, the bundle's stable ID,
  our table and row ID, a hash of the mapped content, and the batch that created it and the batch
  that last saw it. The source, kind and bundle ID together are unique.
- **Upsert:** look the record up in `import_refs`. Not there: insert the row and its reference in
  one transaction. There with the same hash: skip. There with a different hash: update the row.
  Running the same bundle twice therefore creates nothing the second time.
- **Remove a batch:** delete, in reverse phase order, every row whose reference was created by
  that batch, then the references. Rows changed in the app since the import are listed first and
  need `--force`.

### 6.4 Order

Teams, stages and fields → people → tickets → parents and links → comments → history and worklogs
→ attachments → key counters → verify. This is the brief's order.

### 6.5 What the import never does

- **No emails, invitations or notifications.** The importer writes to the database directly. It
  never calls the invitation code, never writes an inbox row, and creates no Cognito user.
  Placeholders have no email address. A test proves it: after an import of a fake bundle, the
  invitation stub has zero calls and the inbox is empty.
- **No ticket content outside the database.** Logs, reports and errors carry record IDs, keys,
  field names and counts only. Commit messages likewise.
- **No bundle data in the repository.** The bundle is read by path. Tests use made-up records in
  the bundle's format, built by a generator in the test folder.
- **No `Import_Bundle_private`.** There is no option for it.

### 6.6 Staging first

There is one server, so staging is a second place, not a second server:

<table>
  <tr><th valign="middle">Step</th><th valign="middle">Where</th><th valign="middle">Who runs it</th></tr>
  <tr><td valign="middle">1. Dry run</td><td valign="middle">Your PC, against the bundle folder</td><td valign="middle">You, one command</td></tr>
  <tr><td valign="middle">2. Staging import</td><td valign="middle">Your PC, into a local database and a local files folder</td><td valign="middle">You. You review it in the app at <code>localhost</code></td></tr>
  <tr><td valign="middle">3. Dry run on live</td><td valign="middle">The server</td><td valign="middle">You, through AWS Systems Manager</td></tr>
  <tr><td valign="middle">4. Backup, then live import</td><td valign="middle">The server</td><td valign="middle">You</td></tr>
  <tr><td valign="middle">5. Verify, then clean up</td><td valign="middle">The server</td><td valign="middle">You</td></tr>
</table>

For steps 3 to 5 the bundle has to reach the server. You upload it, with your own AWS sign-in, to
a private `imports/<batch>/` folder in the attachments bucket; the importer on the server reads it
from there and copies each attachment inside S3, so file bytes never pass through the server. The
folder is deleted after verification, and a 7-day expiry rule on `imports/` is added as a backstop
(the only infrastructure change, in the same Region).

I never run the live import or any AWS command; that stays with you, as the project rules say.

### 6.7 Tests

A fake-bundle generator and tests for: every mapping in section 3; running twice changes nothing;
removing a batch leaves nothing behind; original dates survive; no notification is sent; a
tampered file fails the manifest check; each problem in section 5.

## 7. What I noticed that you should know

<table>
  <tr><th valign="middle">#</th><th valign="middle">Observation</th></tr>
  <tr><td valign="middle" align="center">1</td><td valign="middle">The bundle's attachment count is 1,834 and 264 MB; the brief says 1,846 and about 270 MB. The difference is probably the 13 deleted NP tickets. The manifest is the target</td></tr>
  <tr><td valign="middle" align="center">2</td><td valign="middle">The bundle's ND2 workflow marks Processing, Validation and Drop as "todo" (section 3.2)</td></tr>
  <tr><td valign="middle" align="center">3</td><td valign="middle">The bundle files on the personal PC are OneDrive placeholders that are not downloaded. Before steps 1 and 2 of section 6.6, the <code>Import_Bundle</code> folder needs "Always keep on this device"</td></tr>
  <tr><td valign="middle" align="center">4</td><td valign="middle"><code>OTSI Internal Comment</code> is marked internal in the brief. We have no per-field privacy: every signed-in person sees every team's items (data-model rule 2)</td></tr>
</table>

## 8. Decisions I need from you

<table>
  <tr><th valign="middle">#</th><th valign="middle">Decision</th><th valign="middle">My proposal</th></tr>
  <tr><td valign="middle" align="center">1</td><td valign="middle">Jira project → team, keys <code>NP</code>, <code>NDAP</code>, <code>ND2</code>, with digits allowed in team keys</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">2</td><td valign="middle">Stage types in section 3.2, including the added empty "In progress" for NDAP</td><td valign="middle">As listed</td></tr>
  <tr><td valign="middle" align="center">3</td><td valign="middle">Add NP's unused statuses (Backlog, In Progress, Review) as empty stages</td><td valign="middle">Yes, so NP is usable for new work</td></tr>
  <tr><td valign="middle" align="center">4</td><td valign="middle">Raise the description limit in the database to 200,000 characters</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">5</td><td valign="middle">Signed download links for attachments, and a higher size limit if the dry run needs one</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">6</td><td valign="middle">Import every custom field in <code>projects.json</code>, including <code>Row-col Sorting</code> and NDAP's three little-used fields</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">7</td><td valign="middle">Email addresses inside descriptions and history: import as they are, or mask</td><td valign="middle">As they are</td></tr>
  <tr><td valign="middle" align="center">8</td><td valign="middle"><code>OTSI Internal Comment</code>: import (visible to all signed-in people) or leave out</td><td valign="middle">Leave out until fields can be private</td></tr>
  <tr><td valign="middle" align="center">9</td><td valign="middle">Staging on your PC as in section 6.6, rather than a second server</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">10</td><td valign="middle">Rebuild stage passes from history so dashboards have the past</td><td valign="middle">Not now</td></tr>
</table>
