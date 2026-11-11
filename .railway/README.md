# Mahamm Railway infrastructure

`.railway/railway.ts` defines the production web, PostgreSQL 16, five-minute heartbeat, nightly encrypted backup and private storage resources. The pinned `railway` SDK is a development dependency; use `pnpm install --frozen-lockfile`. The Railway CLI used for this setup is 5.71.0 and must be on `PATH`.

```sh
railway link --project b5f55c1b-70d3-42b0-87f8-e1da4fda8c36 --environment production
railway config plan
railway config apply
```

Review the plan before applying. Removing a declared resource or variable can delete it; never use destructive confirmation blindly. Existing secrets use `preserve()` and must already be provisioned privately in Railway variables. Do not run `config pull --include-variables`, commit plan artifacts, or print variable values. Provider-generated service domains remain outside the managed graph.

The approved plan is Hobby with encrypted nightly dumps and 30-day retention, replacing Pro-only volume backups. See [the runbook](../docs/runbook.md) for deployment, real sign-in verification, restore evidence and recovery procedures. Legacy `railway.toml`/`railway.json` configuration is not used.
