# Ships one branch: push, open a pull request, wait for checks, merge, update main.
# Usage:  pnpm ship <branch-name>        asks before merging
#         pnpm ship <branch-name> -y     merges without asking
# Either way it is you who runs it: merging deploys, and that stays a person's decision.
param(
  [Parameter(Mandatory = $true)][string]$Branch,
  [Alias('y')][switch]$Yes
)

function Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Fail([string]$Text) { Write-Host "`nSTOPPED: $Text" -ForegroundColor Red; exit 1 }

if ($Branch -eq 'main') { Fail 'Give a feature branch, not main.' }

Step "Pushing $Branch"
git push -u origin $Branch
if ($LASTEXITCODE -ne 0) { Fail 'Push failed. If it says permission denied, run: gh auth switch -u gurire' }

Step 'Opening the pull request'
$existing = gh pr list --head $Branch --state open --json number --jq 'length'
if ($LASTEXITCODE -ne 0) { Fail 'Could not ask GitHub about pull requests.' }
if ($existing -eq '0') {
  $title = git log -1 --format=%s $Branch
  $body = (git log -1 --format=%b $Branch) -join "`n"
  if ([string]::IsNullOrWhiteSpace($body)) { $body = $title }
  # Windows PowerShell 5.1 breaks quotes inside arguments to other programs, so the body goes
  # through a file and quotes in the title become single quotes.
  $title = $title -replace '"', "'"
  $bodyFile = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($bodyFile, $body)
  gh pr create --base main --head $Branch --title $title --body-file $bodyFile
  $created = $LASTEXITCODE
  Remove-Item $bodyFile -ErrorAction SilentlyContinue
  if ($created -ne 0) { Fail 'Could not create the pull request.' }
} else {
  Write-Host 'A pull request for this branch is already open.'
}

Step 'Files in this pull request'
gh pr diff $Branch --name-only
Write-Host ''
gh pr view $Branch --json url --jq '.url'
if ($Yes) {
  Write-Host "`nMerging once the checks pass (-y)."
} else {
  $answer = Read-Host "`nMerge this once the checks pass? (y/n)"
  if ($answer -ne 'y') { Fail 'Not merged. The pull request stays open on GitHub.' }
}

Step 'Waiting for GitHub checks'
$started = $false
for ($try = 1; $try -le 12; $try++) {
  gh pr checks $Branch --watch
  if ($LASTEXITCODE -eq 0) { $started = $true; break }
  # Not zero means either a check failed, or the checks for a fresh push have not started yet.
  # Only a check that actually failed stops the ship; anything else waits and looks again.
  $failed = gh pr checks $Branch --json bucket --jq '[.[] | select(.bucket == "fail" or .bucket == "cancel")] | length' 2>$null
  if ($failed -and $failed -ne '0') { Fail 'A check failed. Open the link above to see which one.' }
  Start-Sleep -Seconds 10
}
if (-not $started) { Fail 'Checks did not start. Look at the pull request on GitHub.' }

Step 'Merging'
gh pr merge $Branch --merge
if ($LASTEXITCODE -ne 0) { Fail 'Merge failed.' }

Step 'Updating your local main'
git checkout main
git pull
if ($LASTEXITCODE -ne 0) { Fail 'Could not update main.' }
pnpm install
Write-Host "`nDone: $Branch is merged and main is up to date." -ForegroundColor Green
