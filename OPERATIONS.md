# Operating Iko Connect

Use one application instance with Node 24 and a persistent local SQLite volume.
`docker compose up --build -d` provisions persistent database and backup volumes,
application readiness checks, and a daily backup service retaining 14 snapshots.
Put an HTTPS reverse proxy in front of localhost:4321; production sessions require
HTTPS. Preserve the original Host/Origin and configure the proxy's trusted client
address handling before allowing public signup. Do not run multiple app replicas
against this SQLite volume, or put the database on network storage.

Set `IKO_MONITOR_TOKEN` to a random secret in deployment environment configuration.
`GET /api/health` returns 200 only when a rolled-back database write succeeds, and
503 on lock/storage failures. `GET /api/metrics` requires `Authorization: Bearer`
with that secret; it is disabled when the secret is absent. Metrics are process
local and reset on restart. Scrape every minute and alert on readiness failures,
increasing `save_failures`, `SQLITE_BUSY`, `SQLITE_FULL`, `worker_failure`, or
`draft_failure`; investigate sustained database calls over 100 ms. Alert on an
unhealthy backup container (no successful snapshot in 26 hours).

Request logs are JSON with route templates, method, status, duration, safe error
code and `requestId`. Responses include `X-Request-Id`. Logs omit queries, bodies,
port labels, project titles, account identifiers, cookies and raw error messages.
Keep metrics private and use normal deployment log retention/access controls.
Bounded streaming JSON parsing protects project and library writes even when
Content-Length is absent. Configure proxy body/time limits as an additional layer.

## Backups and restore

For a non-container deployment, set `IKO_DATABASE_PATH`, `IKO_BACKUP_DIR`, and
optionally `IKO_BACKUP_RETENTION`, then run `npm run backup` daily with your process
scheduler. `node scripts/backup-scheduler.mjs` is the bundled scheduler; set
`IKO_BACKUP_INTERVAL_HOURS` (minimum 1). Backup directories/files are private.
The [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto)
snapshot includes committed WAL changes and is integrity-checked before retention
removes older snapshots. Never copy only the live `.sqlite` file. Transfer verified
snapshots to independent encrypted storage; the local volume alone cannot protect
against host loss. Off-host transfer credentials belong in deployment tooling.

Run `node scripts/restore-database.mjs BACKUP NEW_DATABASE_PATH`. It validates the
snapshot and refuses to overwrite an existing path. Stop the app, restore to a
fresh persistent path, set `IKO_DATABASE_PATH` to it, and restart. Check health,
login, project revisions, private presets, connector IDs and manual bends before
accepting traffic. Keep the old database until the verification succeeds. A
restore drill runs in unit tests against a live WAL database and fresh path.

Database upgrades are tracked in `schema_migrations`, applied transactionally, and
safe to rerun. Existing databases are adopted without dropping data. A newer
unknown schema fails startup; restore a pre-upgrade backup for rollback. Project
and export document version 0 migrates to 1 while retaining IDs and manual bends;
future versions are rejected instead of being interpreted silently.

Schema version 3 adds owner-controlled read-only project links. Existing projects
remain private. Link tokens are stored in the database and included in backups;
protect backups as account data. A restore can restore links that were active in
that snapshot, including links revoked afterward. Disable those links again if
needed. Requests to `/view/:token` are logged using that template, never the token.
Respect `Cache-Control: no-store` on project and viewer responses at the reverse
proxy/CDN so revocation and account privacy are preserved. Enable Brotli or gzip
at the HTTPS proxy for HTML, CSS, JavaScript, and JSON; retain the Node adapter's
immutable cache policy for fingerprinted `/_astro/` assets.

## Release checks

From a clean checkout: `npm ci`, `npx playwright install --with-deps`,
`npm run check`, then `npm run test:browser`. The browser suite owns a disposable
database and test accounts, never uses production credentials, and retains traces
and screenshots on failures. GitHub Actions runs these checks on pushes and PRs.
`npm run benchmark:canvas` records the 500-node / 2,000-cable browser baseline.
Set `IKO_DISABLE_CULLING=true` only to diagnose rendering or record the unculled
comparison; unset it to restore viewport culling. The performance fixture gives
each cable a distinct destination socket and exercises a free socket reconnect.

Activation of the deployment, external alerting and off-host backup destinations
requires your hosting environment. These files configure the local deployment;
they do not claim an existing production host has been changed.
