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

Run from the **office laptop**, which has the AWS command line and your sign-in. Nothing here is
run from a Claude session. Sign in first if the day's sign-in has expired:

```
aws login --profile mgmt
```

Use one batch ID throughout, for example `live-1`.

| Step | Command                                                                     | What it does                                                                        |
| ---- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1    | `pnpm live-import upload --bundle "<path to Import_Bundle>" --batch live-1` | Copies the bundle to a private folder, `imports/live-1/`, in the attachments bucket |
| 2    | `pnpm live-import dry-run --batch live-1`                                   | Validates on the server. Writes nothing                                             |
| 3    | `pnpm live-import apply --batch live-1`                                     | Takes a database backup, then imports                                               |
| 4    | `pnpm live-import verify --batch live-1`                                    | Runs the acceptance checks on the server                                            |
| 5    | `pnpm live-import cleanup --batch live-1`                                   | Deletes the uploaded bundle                                                         |

Each of steps 2 to 4 starts the importer inside the running API container through AWS Systems
Manager, waits, and prints what the importer printed: counts and finding codes, no ticket text.

- The bundle folder must be downloaded on the laptop too (**Always keep on this device**).
- Attachments are copied inside S3, from `imports/live-1/files/` to `import/jira/…`; their bytes
  never pass through the server.
- The site stays up during the import. Do it at a quiet time anyway.
- If step 5 is forgotten, the bucket deletes the uploaded bundle after 7 days.

To undo a live import:

```
pnpm live-import remove --batch live-1
```

Add `--force` if imported items were changed in the app since. The backup taken in step 3 is the
other way back; restoring it is in `docs/runbook.md`.

## Options

| Option                | Does                                               |
| --------------------- | -------------------------------------------------- |
| `--team NP`           | Limit a run to one team. May be repeated           |
| `--report <file>`     | Where to write the report                          |
| `--check-files`       | With `--verify`, read back every stored attachment |
| `--remove-batch <id>` | Remove what a batch created                        |
