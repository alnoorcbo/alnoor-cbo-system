# Al-Noor CBO — technical handover

This document lets another competent developer take over the system without asking anyone. It belongs to the organisation.

## What it is
A Node.js (Express) web application backed by PostgreSQL. The front end is a plain HTML/CSS/JavaScript installable web app (PWA) served by the same Node process from `public/`. No build step.

## Who owns what (fill in and keep current)
| Item | Account owner (organisation email) | Second owner |
|---|---|---|
| Source code repository (GitHub) | | |
| Web host (Render) | | |
| Database (Supabase) | | |
| Domain (when bought) | | |
| Backup passphrase | stored with two officers | |

Never register these under one person's personal email.

## Configuration (environment variables)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. On Supabase use the **Session pooler** string. |
| `DATABASE_SSL` | `require` for hosted databases; empty for local. |
| `JWT_SECRET` | At least 32 random characters. Changing it signs everyone out. |
| `JWT_EXPIRES_IN` | Session length, default `8h`. |
| `TRUST_PROXY` | `1` when behind a hosting provider's proxy. |
| `PORT` | Default 3000 (hosts set this themselves). |

## Run locally
1. Install Node.js and PostgreSQL. 2. `npm install`. 3. `npm run provision -- <postgres password>` (creates database `alnoor_cbo`, limited login `alnoor_app`, writes `.env`). 4. `npm run migrate`. 5. `npm run create-admin -- <username> <email> <password> <first> <last> <phone> Chairperson`. 6. `npm start`. 7. `npm test` runs the automated tests (set `TEST_DATABASE_URL` to test against real PostgreSQL).

## Database (migrations in `migrations/`, applied automatically at start-up, tracked in `schema_migrations`)
`users`, `members` (one member per user via unique `user_id`), `membership_status_history`, `contributions` (amounts in cents; corrections are `reversal` rows, never edits), `audit_logs`, `role_permissions` (what each office may do), `office_transfers` and `office_transfer_approvals` (leadership succession), `password_resets` (one-time codes, stored hashed).

## Rules the code enforces
- Authorization is checked on the server on every request, from the database (role and permissions are never trusted from the token).
- Public registration always creates an Ordinary Member with status `pending`.
- A member can only see their own record and ledger.
- Office transfers: no self-nomination; the proposer and nominee cannot approve; two approvals from other officers (fewer only while too few officers exist); the outgoing officer loses access immediately; history stays intact.
- Permissions are editable by whoever holds `permissions.manage`; the last holder cannot remove it.
- Every sensitive action is written to `audit_logs`.

## Backups and restore
- Manual: `npm run backup` (needs `pg_dump`) writes `backups/*.dump`.
- Automatic: `.github/workflows/backup.yml` runs daily on GitHub, encrypts with the repository secret `BACKUP_PASSPHRASE`, keeps 30 days. Requires secrets `BACKUP_DATABASE_URL` and `BACKUP_PASSPHRASE`. Run it once by hand (Actions tab, Run workflow) to confirm it works.
- Decrypt: `gpg --output backup.dump --decrypt alnoor-cbo-YYYYMMDD.dump.gpg`.
- Restore into an empty database: `pg_restore --no-owner -d "<connection string>" backup.dump`.
- Test a restore at least once every quarter. A backup never restored is not proven.

## Recovery procedures
- **Officer forgot password:** another officer with `users.issue_reset` issues a code (Members tab, "Reset code").
- **Only officer locked out / no officer available:** someone with server access runs `npm run reset-password -- <username> <new password>`. This is audited and signs all sessions out.
- **Host failure:** create a new web service from the repository with the same environment variables; data is in the database, not on the host.
- **Database failure:** create a new database, restore the latest backup, point `DATABASE_URL` to it.
- **Developer unavailable:** give this repository and this document to any Node.js developer.

## Not built yet (from the blueprint)
Donations, expenses, projects, meetings and attendance, constitution and documents, announcements and complaints, offline use and sync, reports. Hosting domain and monitoring.
