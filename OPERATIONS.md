# Operating Iko Connect

Use one application instance with Node 24 and a persistent local SQLite volume.
`docker compose up --build -d` provisions persistent database and backup volumes,
application readiness checks, and a daily backup service retaining 14 snapshots.
Put an HTTPS reverse proxy in front of localhost:4321; production sessions require
HTTPS. Preserve the original Host/Origin and configure the proxy's trusted client
address handling before allowing public signup. Do not run multiple app replicas
against this SQLite volume, or put the database on network storage.

## One instance, one SQLite file

Iko Connect keeps everything (accounts, sessions, projects, libraries, view links
and the login rate limits) in one SQLite file, written by one Node process. That
is a deliberate limit for version 1, and it shapes how you run it:

- **One app instance only.** Do not run replicas, a second container on the same
  volume, or a blue/green pair that overlaps. SQLite locks one file on one host;
  two writers corrupt or block each other, and rate limits would split.
- **Local disk only.** The volume must be a local disk on the same host. Network
  file systems (NFS, SMB, most cloud "shared" volumes) break SQLite's locking and
  its WAL mode.
- **Deploys restart the service.** Updating means stopping the old process and
  starting the new one: expect a few seconds of unavailability. Open editors keep
  unsaved changes as a local draft and retry for about 30 seconds; after that,
  the next edit (or the browser reconnecting) saves them.
  Take a backup before every upgrade; migrations cannot be rolled back except by
  restoring one.
- **Scale up, not out.** More CPU, memory and a faster disk help. If one host is
  no longer enough, or you need zero-downtime deploys or several regions, replace
  `src/server/db.ts` with a client for a database server (such as PostgreSQL) and
  move the rate limits there before running more than one instance.
- **The volume is the data.** Losing the host loses everything since the last
  off-host backup. Backups below are the only protection; test a restore.

With Docker Compose, the `database` volume holds the live file and the `backups`
volume the snapshots. Keep both on local disk, and copy snapshots off the host.

## Recovery email and proxy setup

Email is required to open registration. New accounts must confirm their address
from an emailed link (valid 24 hours) before they can use the app; unconfirmed
accounts are removed after 7 days, and a password reset also confirms the address.
A production build without working mail settings (`SMTP_HOST`, `SMTP_FROM` and an
HTTPS `IKO_PUBLIC_URL`) refuses new registrations; existing accounts keep working.
Development servers without mail confirm new accounts immediately. Registration is
limited to five new accounts per client address per hour, on top of the shared
sign-in limit. Accounts created before schema version 6 count as confirmed.

Copy `.env.example` to `.env` for Docker Compose and replace the example values,
or provide them through the Node server's runtime environment. For a direct Node
deployment, `node --env-file=.env dist/server/entry.mjs` loads that file. Keep it
private and out of Git. Plain HTTP development should leave `IKO_PUBLIC_URL`
unset; recovery email requires an HTTPS origin.

- `IKO_PUBLIC_URL`: the canonical HTTPS origin, e.g. `https://connect.example.com`,
  with no credentials, path, query or fragment. It controls reset links and Origin
  verification behind TLS termination; incoming Host headers cannot change it.
- `SMTP_HOST`, `SMTP_PORT`: provider host and submission port (default 587).
  Port 465 uses implicit TLS; other remote ports require STARTTLS and valid TLS
  certificates. Only loopback SMTP may run without TLS, for the test mail server
  or a local relay.
- `SMTP_FROM`: a sender address verified with your mail provider.
- `SMTP_USER`, `SMTP_PASSWORD`: the provider's submission credentials, supplied
  together. They may both be empty for a trusted local relay.
- `IKO_TRUST_PROXY=true`: opt in only if the app is reachable exclusively through
  a proxy that **overwrites** `X-Real-IP` with the actual peer address. Keep the
  backend bound to localhost, as Compose does. Arbitrary client-supplied forwarded
  addresses must never reach the application unchanged. Without this opt-in,
  authentication limits use the adapter's client address.

For example, inside an existing Nginx HTTPS server's `location /` block:

```nginx
proxy_pass http://127.0.0.1:4321;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For "";
proxy_set_header X-Forwarded-Host "";
proxy_set_header X-Forwarded-Proto $scheme;
client_max_body_size 3m;
```

The [Nginx header reference](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)
describes overwriting and suppressing headers. `GET /api/health` reports
`passwordRecovery: "configured"` when configuration is complete, or `"unavailable"`
otherwise. This validates configuration, not connectivity or delivery. Before
accepting signups, request a reset for a controlled account through the public
HTTPS origin, verify actual delivery and expiry, then sign in with the replacement
password. Set the provider's required sender/domain records and review delivery
logs without recording reset links. The [SMTP transport documentation](https://nodemailer.com/smtp)
describes TLS and provider options. Authentication/reset forms are bounded to
16 KiB before scrypt.

Recovery requests allow 10 per client IP per 15 minutes and 3 emails per address
per hour. They never block ordinary sign-in or reveal whether an account exists.
SMTP work runs asynchronously with at most 10 concurrent deliveries and three
attempts per reset message. Metrics include `recovery_mail_sent`,
`recovery_mail_retries`, and `recovery_mail_failures`; alert on failures. Delivery
jobs are in memory, so a restart during sending may require another request.
Do not enable SMTP protocol/debug logs, which can expose reset links and account
addresses. The browser test server captures SMTP locally and deliberately rejects
the first message to test retries; it never delivers to the internet.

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
snapshot, refuses to overwrite an existing path, and discards all restored device
sessions and password-reset tokens. Stop the app, restore to a
fresh persistent path, set `IKO_DATABASE_PATH` to it, and restart. Check health,
login, project revisions, private presets, connector IDs and manual bends before
accepting traffic. Keep the old database until the verification succeeds. A
restore drill runs in unit tests against a live WAL database and fresh path.

Account deletion removes live account data immediately, with dependent project
links, libraries, sessions and resets deleted by foreign-key cascades. The UI
explains that downloaded/local copies and retained backups are separate. Publish
the deployment's backup retention policy (Compose defaults to 14 daily snapshots).
Keep an access-controlled operational record of deletion requests until the last
affected backup expires. Before making an older restore live, reapply deletions
made since the snapshot and account for credentials changed since that snapshot;
the restore CLI's session/reset purge alone cannot reconstruct later deletions or
password changes. Retained backups must not silently revive deleted accounts.

Database upgrades are tracked in `schema_migrations`, applied transactionally, and
safe to rerun. Existing databases are adopted without dropping data. A newer
unknown schema fails startup; restore a pre-upgrade backup for rollback. Project
and export document version 0 migrates to 1 while retaining IDs and manual bends;
future versions are rejected instead of being interpreted silently.

Schema version 6 adds email confirmation: `users.email_verified_at` (set for every
existing account) and hashed, single-use confirmation links.

Schema version 5 stores the published version of each read-only link (a snapshot of
the project and its cable routes). Links created before it show the live project
until their owner publishes once.

Schema version 4 adds hashed password-reset tokens with a 30-minute lifetime.
Password replacement and revocation of all sessions/reset links commit in one
transaction. A reset email is not a login session; users sign in normally after
resetting. Reset-token paths are redacted in request logs and served with
`no-store`, `no-referrer`, and no-index headers.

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
