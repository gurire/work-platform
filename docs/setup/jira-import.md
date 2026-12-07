# Importing NP, NDAP and ND2 from the Jira bundle

The plan and its decisions are in `docs/import-plan.md`. This page is how to run it.

Rules that always hold:

- The bundle is read where it is. Never copy it into this repository.
- `Import_Bundle_private` is not used; the command has no option for it.
- The command prints counts and finding codes. Reports are written outside the repository, to
  the system's temporary folder unless `--report` says otherwise. They hold keys, field names and
  counts, and no ticket text.
- Nothing is sent to anyone.

## Before you start

1. In OneDrive, right-click the `Import_Bundle` folder and choose **Always keep on this device**,
   then wait until every file shows the solid green tick. Files that are only in the cloud cannot
   be read.
2. Stop `pnpm dev` if it is running. The local database allows one program at a time.

## 1. Dry run (writes nothing)

From the repository folder:

```
pnpm jira-import --bundle "<path to Import_Bundle>"
```

It ends with `Dry run: nothing was written.` and the path of the report. Lines starting with `!`
are findings, with a count each. Send the lines it printed (not the report file) back for review.

## 2. Staging import on this machine

The staging database and files go in a folder **outside** this repository, so no bundle data ever
sits inside it. Set the two folders once per PowerShell window; every command after that uses them:

```
$env:WM_DATA_DIR = "E:\Applications\work-platform-staging\db"
$env:WM_FILES_DIR = "E:\Applications\work-platform-staging\files"
```

Then:

```
pnpm jira-import --bundle "<path to Import_Bundle>" --apply --batch staging-1
pnpm jira-import --bundle "<path to Import_Bundle>" --verify --check-files
pnpm dev
```

The first command imports into the staging database and copies the attachments. The second runs
the acceptance checks and should end with `Verified: everything matches.` The third starts the app
with the same folders; it adds the usual sample people so you can sign in, beside the three
imported teams. Open the address it prints.

To undo it:

```
pnpm jira-import --remove-batch staging-1
```

Add `--force` if you changed imported items in the app and still want them removed. To start
completely clean, stop the app and delete the `work-platform-staging` folder.

## 3. The live import

Not built yet. It needs the importer to read the bundle from a private folder in the attachments
bucket and to be started on the server; see section 6.6 of the plan.

## Options

| Option                | Does                                               |
| --------------------- | -------------------------------------------------- |
| `--team NP`           | Limit a run to one team. May be repeated           |
| `--report <file>`     | Where to write the report                          |
| `--check-files`       | With `--verify`, read back every stored attachment |
| `--remove-batch <id>` | Remove what a batch created                        |
