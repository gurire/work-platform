# First AWS deploy

You run these steps yourself in a terminal. Claude Code sessions are blocked from `cdk deploy`.
Replace `<ACCOUNT>` with your 12-digit account ID and `<REGION>` with your chosen region.

## 1. Secure the account

1. Turn on MFA for the root user, then stop using root for daily work.
2. Billing console → Budgets: create a monthly cost budget with email alerts at 50%, 80% and 100%.
   After the first deploy, add per-environment budgets filtered on the `env` tag
   (activate `env` as a cost allocation tag first).

## 2. Create your everyday admin sign-in

1. Open IAM Identity Center and enable it. This creates a free AWS Organization containing
   just your account; it is still one account.
2. Create a user for yourself, a permission set with `AdministratorAccess`, and assign both
   to your account.
3. On your PC:
   ```bash
   aws configure sso --profile wm-admin
   aws sso login --profile wm-admin
   aws sts get-caller-identity --profile wm-admin
   ```

## 3. Bootstrap CDK and deploy the access roles

```bash
cd infra
pnpm exec cdk bootstrap aws://<ACCOUNT>/<REGION> --profile wm-admin
pnpm exec cdk deploy Access --profile wm-admin
```

This creates the GitHub deploy role (`wm-github-deploy`) and the view-only Claude role
(`wm-claude-dev-view`). It does not create any paid resources.

## 4. Add the view-only profile for Claude and the AWS MCP

Add to `~/.aws/config`:

```ini
[profile wm-claude-view]
role_arn = arn:aws:iam::<ACCOUNT>:role/wm-claude-dev-view
source_profile = wm-admin
region = <REGION>
```

## 5. Let GitHub Actions deploy

In the GitHub repo, open **Settings**:

1. **Environments**: create `development` and `production`. On `production`, add yourself as a
   required reviewer. On a free personal account this may need GitHub Pro for a private repo;
   without it, Prod still only deploys when you start it by hand.
2. **Secrets and variables → Actions → Variables**:
   - `AWS_DEPLOY_ROLE_ARN` = `arn:aws:iam::<ACCOUNT>:role/wm-github-deploy`
   - `AWS_REGION` = `<REGION>`
   - `WM_FIRST_ADMIN_EMAIL` = your own work email. A new database has nobody in it; this person
     is added as its first org admin and emailed a temporary password. It is only used while the
     database is empty, so changing it later does nothing.

## 6. First sign-in

1. The first deploy takes about 20 minutes. When it is green, open the run, open the
   **cdk deploy** step and find `SiteUrl` near the end. That is the site's address.
2. Check your inbox for "You are invited to the Work Platform" and open the site.
3. Sign in with your email and the temporary password, choose your own password, and scan the
   QR code with an authenticator app (two-step sign-in is required for everyone).
4. Open **People & teams** at the bottom of the sidebar. Create your first team, add yourself to
   it, then add people. Each person you add is emailed their own invitation.

If the deploy stops at "Could not assume role with OIDC", the identity GitHub presents does not
match the role. `GITHUB_SUBJECT` in `infra/lib/config.ts` must hold the repository's owner and
repository numbers (`gh api repos/gurire/work-platform --jq '[.owner.id, .id]'`); after changing
it, run `cdk deploy Access` again.

From then on, every push to `main` deploys Dev. Deploy Prod from **Actions → Deploy → Run
workflow → Prod**.
