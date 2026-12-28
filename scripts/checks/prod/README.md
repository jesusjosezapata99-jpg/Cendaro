# Production checks

`.github/workflows/production-checks.yml` runs daily at 04:00 and 11:00 UTC, and on
demand from the Actions tab. It connects to production as the read-only
`monitor_reader` role and:

1. compares the live PostgreSQL catalog with the expected Drizzle schema
   (`packages/api/src/__tests__/integration.catalog-drift.test.ts`),
2. runs the money and audit-chain invariants (`run-invariants.mjs` and
   `financial-invariants.sql`),
3. computes the daily `audit_log` Merkle root and, when configured, signs it and
   posts it to an external notary (`notarize-audit-merkle.mjs`).

Drift, chain tampering or an unreachable database alert through Slack and Sentry
(`alert-monitor.mjs`) when those secrets are set.

## Setup

The workflow fails at "Require the connection secret" until steps 1 to 4 are done.

### 1. Apply the monitor migrations

Apply `packages/db/migrations/031_monitor_role.sql` and
`packages/db/migrations/033_monitor_audit_chain.sql` in production, in that order,
if they are not applied yet. 031 creates `monitor_reader` without login rights.

### 2. Let the role log in

Run this once as `postgres` (Supabase SQL editor or `psql`). Keep the password out
of version control.

```sql
ALTER ROLE monitor_reader WITH LOGIN PASSWORD '<long random password>';
```

The role stays read-only (`default_transaction_read_only = on`,
`statement_timeout = 15s`) and only sees the non-PII columns granted in 031 and 033.

### 3. Build the connection string

GitHub-hosted runners have no IPv6, and the Supabase direct host
(`db.<project-ref>.supabase.co`) is IPv6-only unless the IPv4 add-on is enabled.
Use the session pooler string from Supabase → Connect, with the user set to
`monitor_reader.<project-ref>`:

```text
postgresql://monitor_reader.<project-ref>:<password>@<pooler-host>:5432/postgres?uselibpqcompat=true&sslmode=require
```

(`uselibpqcompat=true&sslmode=require` keeps standard libpq `require` TLS
semantics in `pg` / `pg-connection-string` against the Supabase Supavisor CA chain.)

The workflow refuses any connection string whose user is not `monitor_reader`, so a
privileged URL cannot end up in CI by mistake.

### 4. Add the repository secrets

GitHub → Settings → Secrets and variables → Actions → New repository secret.

| Secret                             | Required | Purpose                                                  |
| ---------------------------------- | -------- | -------------------------------------------------------- |
| `PRODUCTION_MONITOR_URL`           | Yes      | `monitor_reader` connection string from step 3           |
| `SLACK_MONITOR_WEBHOOK_URL`        | No       | Slack alert on drift, tampering or outage                |
| `SENTRY_MONITOR_DSN`               | No       | Sentry alert on the same events                          |
| `AUDIT_NOTARIZATION_WEBHOOK_URL`   | No       | Append-only endpoint that receives the daily Merkle root |
| `AUDIT_NOTARY_ED25519_PRIVATE_KEY` | No       | Ed25519 key that signs the daily Merkle root             |

### 5. Run it once

Actions → Production checks → Run workflow, on `main`. All steps should pass.

| Failing step                         | Likely cause                                                             |
| ------------------------------------ | ------------------------------------------------------------------------ |
| Require the connection secret        | Secret missing, or its user is not `monitor_reader`                      |
| Money and audit-chain invariants     | Wrong pooler host or user name, wrong password, or the project is paused |
| Notarize daily audit_log Merkle root | Migration 033 not applied, or the notary webhook rejected the request    |

## Running locally

Point the scripts at staging, never at production from a laptop:

```bash
PRODUCTION_MONITOR_URL="<staging monitor_reader url>" node scripts/checks/prod/run-invariants.mjs
PRODUCTION_MONITOR_URL="<staging monitor_reader url>" node scripts/checks/prod/notarize-audit-merkle.mjs --out artifacts/audit-merkle-checkpoint.json
```

## Rotating or turning off

- **Rotate:** repeat step 2 with a new password, then update `PRODUCTION_MONITOR_URL`.
- **Turn off:** run `ALTER ROLE monitor_reader NOLOGIN;` and disable the workflow in
  the Actions tab. The `031` and `033` rollback files remove the role's grants.
