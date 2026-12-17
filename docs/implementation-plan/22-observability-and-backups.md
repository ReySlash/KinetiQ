# Observability and backups

## Purpose

A single developer needs enough signal to detect broken deployments and diagnose
requests without operating a large observability platform. The current
prototype baseline starts with API request logs, health checks, Vercel deployment
visibility, bounded logs on two Oracle VPSs, production-only Sentry error
monitoring, and a validated Docker PostgreSQL restore of the Neon database on
the old VPS. The former provisional PostgreSQL container is stopped and
retained for rollback. Recurring
off-provider backups, restore rehearsal, and formal RPO/RTO measurement are
deferred until paid-user infrastructure is justified.

## Logging

NestJS emits structured request JSON to stdout/stderr. The Oracle Nginx proxy emits structured access logs for API traffic, while Vercel provides frontend deployment and runtime logs. Nginx supplies a request ID and the API validates or generates one, returns it in the response, and includes it in API request logs. End-to-end correlation through Vercel and future audit records remains follow-up work.

Recommended API log fields: timestamp, level, service, environment, version/commit, requestId, method, route template, status, durationMs, authenticated actor ID only when needed, and safe error code. Do not log query strings containing search if privacy policy treats them as sensitive, raw request/response bodies, cookies, authorization headers, database URLs, storage keys where sensitive, passwords, tokens, notes, or upload bytes.

Use size/time rotation at the host log driver or ship to a managed service. Set retention explicitly (for example 14–30 days for app logs in MVP) and cap disk use so logs cannot fill the VPS.

## Health and readiness

- API `/api/health/live`: process/event loop alive; no dependency calls.
- API `/api/health/ready`: database connectivity and completed critical startup state with short timeout.
- Web `/health`: the deployed Next.js application can respond.
- The API container uses liveness/readiness probes; Vercel owns frontend runtime health and replacement.
- The API readiness path currently validates the private connection from the new
  API VPS to Docker PostgreSQL on the old VPS.

Object storage should be monitored through a periodic synthetic check, not every readiness probe, so provider degradation does not restart a healthy API repeatedly. Health responses expose a status and request ID, not credentials, SQL, hostnames, or detailed dependency versions.

## Metrics and alerting

MVP may start with provider/host monitoring plus lightweight application metrics. Track:

- HTTP request rate, 4xx/5xx rate, latency percentiles
- API/web/container restarts and health failures
- database connection saturation, query latency, storage size
- VPS CPU, memory, disk space/inodes, load, network
- upload/transform failures and orphan cleanup backlog
- auth failure/rate-limit spikes
- backup age, size, duration, and success once recurring backups are introduced
- certificate expiry and renewal failure

Alerts must be actionable and reach the developer outside the failed VPS. Initial examples: readiness down for 5 minutes, elevated 5xx, disk above 80/90%, certificate under 14 days, and database/storage connection failures. Add backup-age alerts when recurring backups are introduced.

## Error tracking

Hosted Sentry is the accepted basic error tracker. The web and API use separate
free-tier projects (`kinetiq-web` and `kinetiq-api`) and initialize only in
production. The web captures unhandled browser, React boundary, Server
Component, route-handler, and SSR failures. The API captures unexpected
exceptions and non-health `5xx` responses while excluding normal `4xx` and the
liveness/readiness routes.

Events are error-only. Tracing, profiling, replay, logs, and breadcrumbs are
disabled. A strict allowlist retains only the sanitized route, runtime, request
ID, HTTP method/status where applicable, release, environment, and stack trace.
Names, emails, user IDs, cookies, authorization headers, request/response
bodies, query strings, form values, notes, and workout payloads must never be
sent. Sentry transport failures must not affect application responses.

Production releases use the reviewed Git SHA and upload private source maps at
build time. Source-map credentials are build-only and must not enter runtime
artifacts. Hosted organization/projects, quota notifications, new/regressed
issue email alerts, and controlled web/API event capture have been verified.
API source-map resolution remains open: the runtime release mismatch was fixed
and the latest controlled event reached release `1aabd1064a3f`, but Sentry
currently shows no source-map uploads for that release and still displays
compiled JavaScript frames. Diagnose the CI upload/matching step, then trigger
another API failure and confirm that Sentry resolves the frame to repository
TypeScript.

## Backup strategy

### PostgreSQL — current prototype policy

- The active database is an isolated Docker PostgreSQL restore of the Neon
  custom-format dump on the old VPS. It is persistent for this recovery
  deployment but is not, by itself, a backup strategy.
- The restore was validated before switching the API `DATABASE_URL`; the dump
  and named Docker volume are retained locally.
- The former provisional database is stopped but retained for rollback. The
  new API VPS is not a database-backup target.
- When the product moves to the consolidated paid-user VPS, introduce an
  encrypted recurring logical backup outside both the VPS and Neon, covering
  Better Auth and application schemas consistently.

### Media

Enable object versioning or provider replication/lifecycle according to cost. Back up the metadata database and objects such that keys remain consistent. Local development files need no production backup; production must not rely only on the VPS filesystem.

### Configuration

Back up encrypted operational configuration, Nginx/Compose definitions (also in git), and a credential inventory. Secrets themselves require a secure recovery method outside the server.

## Restore procedure

Restore rehearsal is deferred for the current small prototype beta. Before
launching the paid-user infrastructure, restore the latest external backup into
an isolated database, run integrity and foreign-key checks, boot a staging API,
confirm auth/reference/routine/session/analytics reads, and record duration and
gaps. A recurring backup program is not considered operational until a restore
drill has passed.

Formal RPO/RTO targets are deferred for the current prototype. Define and
measure them when recurring backups and the consolidated host are introduced.

## Operational runbooks

Create concise runbooks for deploy failure, database unavailable, full disk, expired certificate, object storage outage, backup failure, secret rotation, compromised account, and restore. Each identifies detection, immediate containment, safe diagnosis, recovery, verification, and escalation/provider links.

## Testing and current acceptance

Automated tests cover health behavior, dependency timeout, API request-ID
propagation, production monitoring configuration, Sentry event sanitization,
API exception filtering, and web error-boundary capture. Hosted Sentry setup and
web failure notification have been verified. A controlled production API `500`
has also been captured with the route/status, request ID, and sanitized error
content, and the API recovered after PostgreSQL was restarted. The event was
grouped into the existing issue, so this test confirmed capture rather than a
new email notification. New-issue email delivery was verified separately. The
remaining API Sentry acceptance is source-map resolution to repository
TypeScript after the runtime release mismatch is corrected. Other
remaining prototype operational acceptance includes certificate renewal,
host/uptime alerts, and safe manual snapshots before risky database changes.
The stronger backup standard remains deferred until recurring backups and
restore can be measured on the consolidated host.

## Future extensions and open questions

OpenTelemetry traces, Prometheus/Grafana, centralized log search, and
SLO/error-budget practices can follow usage. Off-host uptime monitoring, host
resource alerts, log retention/search, backup bucket/region, encryption-key
custody, and drill frequency remain post-launch operational decisions.
