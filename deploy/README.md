# Closed-beta deployment runbook

## Current recovery topology

KinetiQ's closed beta uses:

- `https://kinetiq.reyslash.com`: Next.js frontend hosted by Vercel;
- `https://api.kinetiq.reyslash.com`: Dockerized NestJS API on the new Oracle
  VPS;
- Nginx and Certbot on the old Oracle VPS as the public API entry point;
- Docker PostgreSQL on the old Oracle VPS as the provisional database;
- Neon PostgreSQL as the source database to restore when its quota is available.

The current private network is:

```text
Vercel frontend
  └─ HTTPS → old VPS Nginx
                └─ private → new VPS API:3000
                                  └─ private → old VPS PostgreSQL:5432
```

The old VPS private address is `10.0.0.102`; the new API VPS private address
is `10.0.0.216`. Oracle Security List rules and host iptables restrict the
database and API ports to those private peers. The public API hostname remains
served by the old VPS Nginx.

The browser calls same-origin `/api`. Vercel executes the rewrite configured in
`apps/web/next.config.ts` and forwards the request to the server-only
`API_PROXY_URL`. The API hostname is still publicly routable, so protected API
routes must always enforce authentication, roles, and ownership; CORS is not an
authorization boundary.

The repository's `compose.prod.yml` can still build both services for local
production validation or a future self-hosted web deployment. The current beta
deploys only the API container to Oracle; Vercel builds and runs the web app.

The checked-in `deploy/nginx/kinetiq.conf` still represents the earlier
single-host web/API layout and must not be copied over the working VPS
configuration. Synchronizing that template with the API-only production host
is an outstanding repository task.

## Release workflow

1. Merge tested work from `dev` into `main` through review.
2. Confirm GitHub Actions passes on the reviewed `main` commit.
3. Let Vercel deploy the frontend from that commit with:
   - `NEXT_PUBLIC_SITE_URL=https://kinetiq.reyslash.com`
   - `NEXT_PUBLIC_API_URL=https://kinetiq.reyslash.com`
   - `API_PROXY_URL=https://api.kinetiq.reyslash.com`
   - `NEXT_PUBLIC_SENTRY_DSN` for `kinetiq-web`
   - `SENTRY_AUTH_TOKEN` with source-map upload scope
   - `SENTRY_ORG`
   - `SENTRY_PROJECT=kinetiq-web`
4. On the VPS, fetch and check out the same reviewed SHA.
5. Apply Prisma migrations to the active PostgreSQL database with production
   credentials.
6. Export the API source-map build credentials, then build and restart the API
   image with `COMMIT_SHA` set to that SHA and the `kinetiq-api` runtime DSN.
7. Verify private-container and public HTTPS health endpoints.
8. Run the closed-beta acceptance journey and record the deployed SHA and
   migration state.

The API deployment workflow is defined in `.github/workflows/deploy-api.yml`.
It runs only for reviewed commits pushed to `main`, builds the API image in
GitHub Actions, pushes immutable SHA and `main` tags to Docker Hub, and pulls
the reviewed SHA on the new API VPS. The VPS stores its runtime `.env` outside
the repository at `/home/ubuntu/kinetiq-api/.env`; the workflow must never
upload or overwrite that file.

`deploy/api.compose.yml` sets the runtime `COMMIT_SHA` from `IMAGE_TAG`, so the
immutable image tag remains authoritative even if the VPS `.env` contains a
stale value. This keeps the Sentry release aligned with the code that is
actually running.

Configure these GitHub Actions secrets before merging the deployment workflow:

`SENTRY_AUTH_TOKEN` and `SENTRY_ORG` must be configured in the protected
`production` environment used by the `build-and-push` job. The workflow fails
before building if either value is missing. The API build stage is intentionally
uncached so a previous Docker layer cannot skip the source-map upload.

- `DOCKERHUB_USERNAME`
- `DOCKERHUB_TOKEN` (a Docker Hub access token, never a password)
- `SENTRY_AUTH_TOKEN` (source-map upload scope)
- `SENTRY_ORG`
- `VPS_HOST`
- `VPS_USER`
- `VPS_SSH_KEY`

Create `/home/ubuntu/kinetiq-api/.env` on the new API VPS from the reviewed
production configuration before deployment. Its `DATABASE_URL` currently
points to the Docker PostgreSQL service on the old VPS. Restrict API port
`3000` to the old VPS private address; the old VPS Nginx remains the public
HTTPS entry point.

Never deploy an arbitrary working tree or edit `main` directly on the VPS.
Production fixes made during an incident must be committed, pushed, reviewed,
and merged back into `dev` so Git remains authoritative.

## API host configuration

The API container runs on the new VPS and listens on port `3000`. Oracle and
host firewall rules allow that port only from the old VPS private address.
Nginx on the old VPS terminates HTTPS for `api.kinetiq.reyslash.com`, proxies
to `10.0.0.216:3000`, forwards request IDs and standard proxy headers, and
applies request-size, timeout, security-header, and rate-limit policy.

Validate changes before reload:

```sh
sudo nginx -t
sudo systemctl reload nginx
sudo certbot renew --dry-run
```

## Production configuration

Keep production values outside Git. The VPS API requires `NODE_ENV`, `PORT`,
`WEB_ORIGIN`, the active PostgreSQL `DATABASE_URL`, `BETTER_AUTH_URL`, a high-entropy
`BETTER_AUTH_SECRET`, Resend configuration, and `COMMIT_SHA`. Vercel owns the
web variables listed above. The API also requires `SENTRY_DSN` at runtime.
Production, CI, and local credentials must remain separate.

The API image build consumes `SENTRY_AUTH_TOKEN` through a Docker BuildKit
secret and reads `SENTRY_ORG` plus `SENTRY_PROJECT=kinetiq-api` as build
metadata. The token is not a runtime environment variable and must not be stored
in `deploy/production.env`. Monitoring is disabled for local, test, CI, and
preview execution.

## Database migrations and recovery

The current active database is the persistent Docker PostgreSQL service on the
old Oracle VPS. It has been migrated and seeded with the reviewed KinetiQ
schema and reference data. Neon is temporarily unavailable because its free
compute quota was exhausted; it remains the production source to dump when the
quota resets.

When Neon is available again:

1. Create a custom-format logical dump from Neon.
2. Back up the provisional PostgreSQL database.
3. Restore Neon into a separate local database on the old VPS.
4. Verify schema, row counts, authentication data, reference data, routines,
   programs, and representative API reads.
5. Switch the API `DATABASE_URL` only after verification.
6. Keep the provisional database until the restored database is accepted.

For the active database, run from the reviewed checkout:

```sh
pnpm install --frozen-lockfile
pnpm --filter api prisma:migrate:deploy
```

Use only the reviewed, idempotent reference-data initialization procedure.
Never run `prisma migrate dev`, database reset commands, or destructive seeds
against production.

## Verification

On the VPS:

```sh
curl --fail http://127.0.0.1:3000/api/health/live
curl --fail http://127.0.0.1:3000/api/health/ready
```

From outside the VPS:

```sh
curl --fail https://api.kinetiq.reyslash.com/api/health/live
curl --fail https://api.kinetiq.reyslash.com/api/health/ready
curl --fail https://kinetiq.reyslash.com/health
```

Also verify signup, verification email, sign-in/out, public reference reads,
owner-scoped routines/programs/workouts/analytics, important images, responsive
layouts, and safe production errors. Before inviting testers, intentionally
exercise one controlled web error and one existing controlled API `500` path in
a private verification session. Confirm each event reaches the correct Sentry
project, resolves to repository source, contains release/request-ID metadata,
contains none of the prohibited request or identity data, and triggers the
new-issue email alert. Do not add a public error-trigger endpoint.

## Rollback

Vercel retains frontend deployments that can be promoted for rollback. For the
API, keep the previous reviewed SHA/image available, check it out on the VPS,
rebuild/restart the API service, and repeat the health and smoke checks.
Database changes must remain compatible with the previous API during the
rollback window. Prefer a forward database fix; never automatically reverse a
production migration.

## Post-launch work

External encrypted logical backups, restore rehearsal, detailed RPO/RTO
measurement, off-host uptime/VPS resource alerts, exhaustive incident runbooks,
automated API deployment orchestration, and operational dashboards remain
post-launch work.
