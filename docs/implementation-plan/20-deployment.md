# Deployment

## Current recovery architecture

The current recovery topology has three independently operated tiers, with the
API and database split across two Oracle VPSs:

```text
Browser
  └─ https://kinetiq.reyslash.com (Vercel / Next.js)
       └─ /api rewrite
            └─ https://api.kinetiq.reyslash.com (Nginx / old Oracle VPS)
                 └─ private → Dockerized NestJS API / new Oracle VPS
                              └─ private → Docker PostgreSQL / old Oracle VPS
```

Vercel is the only web host. Oracle runs the API container, not the production
Next.js frontend. Nginx and Certbot on the old VPS terminate HTTPS for the API
hostname and proxy to the new API VPS at `10.0.0.216:3000`. PostgreSQL runs in
a persistent Docker container on the old VPS at `10.0.0.102:5432`. Oracle
Security List and host firewall rules restrict both private ports to the
corresponding peer; the database is not publicly exposed.

Neon remains the source database for the recovery migration. It is currently
quota-blocked, so it must be dumped and restored into an isolated local
database before replacing the provisional PostgreSQL database.

The API hostname is intentionally reachable because Vercel must reach it and
public reference endpoints are supported. CORS and origin checks protect
browser behavior but are not authentication. Sessions, roles, owner-scoped
queries, DTO validation, and rate limits remain authoritative for protected
resources.

## Web deployment on Vercel

Vercel builds `apps/web` from a reviewed `main` commit. Production variables:

- `NEXT_PUBLIC_SITE_URL=https://kinetiq.reyslash.com`
- `NEXT_PUBLIC_API_URL=https://kinetiq.reyslash.com`
- `API_PROXY_URL=https://api.kinetiq.reyslash.com`
- `NEXT_PUBLIC_SENTRY_DSN` for the `kinetiq-web` project
- `SENTRY_AUTH_TOKEN` with source-map upload scope
- `SENTRY_ORG`
- `SENTRY_PROJECT=kinetiq-web`

`API_PROXY_URL` is server-only. Next.js rewrites `/api/:path*` to the Oracle API
without placing the backend origin into application request code. Rewrites do
not replace API authentication or authorization.

Vercel deployment history provides frontend rollback. Preview deployments must
use non-production credentials or be excluded from production trusted origins.
Only Vercel Production builds enable monitoring. They fail closed when the web
DSN, source-map credentials, or deployed Git SHA are absent; preview, CI, test,
and local builds remain unmonitored.

## API packaging and VPS deployment

The API uses the pinned Node 24 multi-stage Dockerfile. The runtime image
contains production API dependencies, compiled output, and generated Prisma
runtime files; it runs as the non-root `node` user and exposes liveness and
readiness health checks.

Build from a reviewed Git SHA and set `COMMIT_SHA` plus the `kinetiq-api`
`SENTRY_DSN` in runtime configuration. API production startup fails when either
value is absent. The runtime value must match the immutable image tag; a stale
`COMMIT_SHA` in the VPS `.env` can override the image value and prevent Sentry
from matching uploaded source maps. Do not
make long-lived edits directly on the VPS. If an emergency change occurs there,
commit it and merge it back through `main` and `dev` immediately so Git remains
authoritative.

The production Compose file remains useful for API deployment, local image
validation, and a possible future self-hosted frontend. The current Vercel beta
does not run its web service on Oracle.

Production API builds upload private source maps to `kinetiq-api`. The GitHub
Actions workflow builds the reviewed `main` SHA, pushes the immutable image to
Docker Hub, and deploys it to the new API VPS. Supply
`SENTRY_AUTH_TOKEN` through the declared Docker BuildKit secret and provide
`SENTRY_ORG`; do not place the upload token in a build argument, runtime image,
or production environment file. The build removes source maps before creating
the runtime image. After deployment, verify that the running container release
matches the image SHA before validating source-map resolution in Sentry.
The production Compose definition sets `COMMIT_SHA` from `IMAGE_TAG`, keeping
the image tag authoritative even when the VPS `.env` contains an older value.

## Database and migrations

The active recovery database is the isolated Docker PostgreSQL restore of the
validated Neon custom-format dump on the old Oracle VPS. The new API VPS
connects to it over the private Oracle network. The restore is held in a named
Docker volume and has passed schema, data, readiness, and representative API
read checks. The former provisional PostgreSQL container is stopped and
retained for rollback; its data has not been deleted.

The API `DATABASE_URL` was switched only after restore verification. Retain the
provisional container and the pre-cutover API environment backup through the
acceptance period, then define the long-term backup and restore policy before
removing either rollback artifact.

Never use `migrate dev`, reset commands, or destructive seed behavior in
production. Reference-data initialization must be reviewed and idempotent.
Record the deployed SHA and migration state for every release.

## HTTPS and proxy behavior

Nginx redirects HTTP to HTTPS for `api.kinetiq.reyslash.com`, forwards host,
client IP, protocol, and request-ID headers, and applies body-size, timeout,
security-header, and rate-limit policy. Validate Nginx before reload and test
Certbot renewal periodically. Trust forwarded headers only from the local
proxy path.

The checked-in `deploy/nginx/kinetiq.conf` is a reference configuration; the
active old-VPS Nginx configuration proxies to the new API VPS. Validate the
installed configuration with `nginx -t` before reloads and keep the API port
private to the old VPS.

## CI and release flow

CI runs on pushes to `dev` and `main` and on pull requests. It validates image
optimization, lint, type checking, API unit/E2E tests, web unit/coverage tests,
mocked browser and accessibility journeys, application builds, production
Docker builds, and clean-database migration deployment. Real-API smoke tests
remain conditional on configured credentials.

Release flow:

1. Validate work on `dev`.
2. Merge through review into `main` after required checks pass.
3. Let Vercel deploy the reviewed `main` commit.
4. Let the deployment workflow pull the same SHA on the new API VPS and apply
   migrations to the active PostgreSQL database.
5. Verify private and public health endpoints.
6. Run the HTTPS acceptance journey and record the release.

The automated API deployment workflow is active; manual VPS changes are
reserved for recovery and configuration tasks.

## Health, logs, and rollback

- `/api/health/live` checks the API process.
- `/api/health/ready` checks database readiness with a short timeout.
- `/health` checks the Vercel Next.js application.
- Nginx and the API propagate request IDs; API request logs are structured and
  exclude credentials and request payloads.
- Separate production Sentry projects receive sanitized web and API errors with
  release metadata and private source-map resolution. They do not receive
  tracing, replay, identity, request contents, normal `4xx`, or health failures.

Rollback the frontend by promoting a known-good Vercel deployment. Roll back
the API by rebuilding/restarting the previous reviewed SHA, provided migrations
remain backward compatible. Database rollback is not an automatic reverse
migration; prefer a forward fix.

## Readiness gates before beta invitations

Basic Sentry error monitoring, new/regressed-issue email alerts, health checks,
bounded logs, and application rollback remain part of the initial beta
baseline. The current prototype has only a few
testers, so automated database backups, isolated restore rehearsal, and formal
RPO/RTO measurement are explicitly deferred. The Neon dump and restored Docker
volume are retained locally, and the provisional Docker PostgreSQL database is
stopped but available for rollback. Revisit full database protection when
the product moves to durable paid-user infrastructure. Off-host uptime and VPS
resource monitoring and advanced operational dashboards remain deferred.
