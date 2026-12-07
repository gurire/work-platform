# People, teams and the first admin

**Status: DRAFT. Written by Claude on 3 Dec 2026 so the first deployment can be signed in to;
not yet approved by a person.** Builds on `specs/sign-in.md` (sections 1.2 and 2.4) and changes
no permission in `specs/permission-matrix.md`.

## Rules

1. **Only org admins manage people and teams.** Everyone else is refused (403), and does not see
   the People & teams page in the sidebar.
2. **Adding a person does two things together:** it creates the Work Platform user (name, work
   email, org role) and sends the sign-in invitation (sign-in spec 1.2). Emails are unique,
   ignoring case.
3. **A failed invitation does not lose the person.** They stay in the list as "not signed in
   yet" and the invitation can be sent again. Someone who has already set their password cannot
   be sent a temporary one.
4. **There is always at least one org admin.** The last one cannot be made a member or viewer.
5. **A team has a key of 2 to 6 letters or digits, starting with a letter** (it starts every
   item key; digits were allowed on 7 December 2026 for imported teams), a name, and may be
   private. Keys are unique and never change. A new team starts with the default stages.
6. **Membership** is set per team as member or team admin, and can be removed. Removing someone
   from a team does not change the items they own.
7. **The first admin.** A new database has nobody in it. When the API starts in production with
   no users at all and `WM_FIRST_ADMIN_EMAIL` set, that person is added as org admin and
   invited. Once anyone exists the setting is ignored.
8. **The site learns where sign-in lives from the API** (`GET /config`, open to everyone): the
   address of the sign-in pages and the public client id. Neither is secret. A deployed site
   that cannot read it shows an error; it never falls back to development sign-in.
9. **The API may only send invitations in Cognito.** It cannot delete accounts, reset
   passwords or change the user pool.
10. Every change here is written to the audit log.

## Not covered yet

- Removing or deactivating a person (and what happens to their items).
- Renaming or deleting a team.
- Changing a person's email.

## Open questions

- Should team admins be able to add and remove their own team's members? Today only org admins
  can.
- Should the first admin's name be asked for, rather than guessed from the email?
