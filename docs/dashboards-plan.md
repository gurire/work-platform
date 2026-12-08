<h1 align="center">Dashboards You Build</h1>
<p align="center">Plan for dashboards made from saved views, with pivot tables, pie charts and trends</p>

<table>
  <tr><td valign="middle"><b>Date</b></td><td valign="middle">8 Dec 2026</td></tr>
  <tr><td valign="middle"><b>Reference</b></td><td valign="middle">WP-DASH-002</td></tr>
  <tr><td valign="middle"><b>Subject</b></td><td valign="middle">What a dashboard is, the widgets it can hold, who may create and share one, and how it is built</td></tr>
</table>

**Status: APPROVED by the owner on 8 December 2026**, with every proposal in section 7 accepted.
All three steps of section 6 are built; step 2 also lets bars lie flat or stand up, with the
same swap button a pivot has. One thing changed in the building: no new permission actions were
needed (section 4).

---

## 1. What the owner asked for

- The teams used pivot tables, pie charts, created versus resolved, and line charts in Jira.
- Leads create dashboards and share them.
- Today the new app has one fixed Dashboard page that nobody can change.

## 2. What a dashboard is

1. **A dashboard is a named page of widgets**, in a two-column grid. A widget is half or full width.
2. **Every widget reads a saved view.** A saved view is a named filter of the Items list, which
   already exists. The widget counts the items that view matches. A widget may instead read
   "everything in a team".
3. **Numbers follow the reader's access.** Each count is worked out through the same permission
   layer as the Items list, for the person looking. Nothing about an item they cannot see can be
   worked out from a dashboard.
4. **Clicking opens the items.** A pie slice, a bar, a pivot cell or a point on a line opens the
   Items list filtered to exactly those items.
5. **The fixed page stays**, as a first tab called "Overview".

## 3. Widgets

<table>
  <tr><th valign="middle">Widget</th><th valign="middle">Shows</th><th valign="middle">Jira equivalent</th></tr>
  <tr><td valign="middle">Number</td><td valign="middle">How many items match</td><td valign="middle">Filter count</td></tr>
  <tr><td valign="middle">Breakdown</td><td valign="middle">Items counted by one field, as a pie or as bars</td><td valign="middle">Pie chart</td></tr>
  <tr><td valign="middle">Pivot table</td><td valign="middle">Items counted by two fields, rows by columns, with totals</td><td valign="middle">Two-dimensional filter statistics</td></tr>
  <tr><td valign="middle">Created vs done</td><td valign="middle">Items created and items finished per week or month, as two lines, with a running-total option</td><td valign="middle">Created vs resolved</td></tr>
  <tr><td valign="middle">Trend</td><td valign="middle">Items per week or month by a date, optionally split by one field, as lines</td><td valign="middle">Line chart</td></tr>
  <tr><td valign="middle">List</td><td valign="middle">The first rows of the view, with chosen columns</td><td valign="middle">Filter results</td></tr>
</table>

Fields a breakdown, pivot or trend can use: team, stage, stage type, owner, priority, kind,
label, project, and every pick-one and person field, including a team's own fields (for ND2:
Sector, Refresh Frequency, Time Granularity and the rest).

Dates a trend can use: created, finished, due. **Finished** is when the item entered its current
Done stage. For imported items that is the date Jira resolved them, so created versus done is
right for NP, NDAP and ND2 from the first day.

## 4. Who may do what

<table>
  <tr><th valign="middle">Action</th><th valign="middle">Who</th></tr>
  <tr><td valign="middle">Create a dashboard</td><td valign="middle">Team admins and org admins ("leads")</td></tr>
  <tr><td valign="middle">Edit or delete a dashboard</td><td valign="middle">Its creator, and org admins</td></tr>
  <tr><td valign="middle">Share a dashboard</td><td valign="middle">Its creator. Shared means every signed-in person can open it</td></tr>
  <tr><td valign="middle">Open a shared dashboard</td><td valign="middle">Every signed-in person, seeing only counts of items they may see</td></tr>
  <tr><td valign="middle">Open a private dashboard</td><td valign="middle">Its creator only</td></tr>
</table>

As built, this needed no change to the permission layer or its matrix. Creating a dashboard asks
for `team.config.edit` on some team, which is what team admins and org admins already have.
Changing one asks that the person is its creator, or has `org.config.edit`. Counting items asks
`item.view`, as the Items list does.

## 5. How it is built

<table>
  <tr><th valign="middle">Part</th><th valign="middle">Detail</th></tr>
  <tr><td valign="middle">Storage</td><td valign="middle">Migration <code>0018_dashboards</code>, expand only: <code>dashboards</code> (name, owner, shared) and <code>dashboard_widgets</code> (dashboard, position, width, title, kind, source, settings)</td></tr>
  <tr><td valign="middle">Counting</td><td valign="middle">One function in <code>packages/shared</code>, next to the Items list filter, so a widget and the list it opens can never disagree. Tested with made-up items</td></tr>
  <tr><td valign="middle">API</td><td valign="middle">Read a dashboard with its widgets' data; create, change and delete dashboards and widgets; preview a widget before saving it</td></tr>
  <tr><td valign="middle">Charts</td><td valign="middle">Drawn in the app as SVG, with no new library. Colours checked for colour-blind safety and contrast in dark and light. Every chart has a table view of the same numbers</td></tr>
  <tr><td valign="middle">Screens</td><td valign="middle">A Dashboards page listing mine and shared; a dashboard page; an "Add widget" dialog (view, kind, fields, title); drag to reorder comes later</td></tr>
</table>

Limits: 20 dashboards per person, 12 widgets per dashboard, a pivot of at most 30 rows by 12
columns with the rest gathered under "Other", a list of at most 50 rows.

## 6. Order of work

<table>
  <tr><th valign="middle">Step</th><th valign="middle">Delivers</th></tr>
  <tr><td valign="middle" align="center">1</td><td valign="middle">Storage, permissions, counting, API. Number, Breakdown, Pivot and List widgets. The Dashboards page with create, edit, share and click-through</td></tr>
  <tr><td valign="middle" align="center">2</td><td valign="middle">Created vs done and Trend widgets</td></tr>
  <tr><td valign="middle" align="center">3</td><td valign="middle">Drag to reorder, duplicate a dashboard, download a widget as CSV</td></tr>
</table>

Each step ships on its own and is usable when it lands.

## 7. Decisions needed

<table>
  <tr><th valign="middle">#</th><th valign="middle">Decision</th><th valign="middle">Proposal</th></tr>
  <tr><td valign="middle" align="center">1</td><td valign="middle">"Leads" means team admins and org admins</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">2</td><td valign="middle">A shared dashboard is open to every signed-in person, not to chosen teams</td><td valign="middle">Yes; counts still follow each reader's access</td></tr>
  <tr><td valign="middle" align="center">3</td><td valign="middle">Widgets read saved views, or a whole team</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">4</td><td valign="middle">Keep the fixed page as the "Overview" tab</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">5</td><td valign="middle">Weeks run Monday to Sunday and months are calendar months, in Asia/Kolkata</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">6</td><td valign="middle">Placeholder owners from Jira appear in owner breakdowns under their Jira names</td><td valign="middle">Yes</td></tr>
  <tr><td valign="middle" align="center">7</td><td valign="middle">Build in the order of section 6</td><td valign="middle">Yes</td></tr>
</table>
