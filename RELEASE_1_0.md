# Iko Connect: path to 1.0

The first six issues are implemented in the repository. Deployment activation,
external alert destinations, off-host backups, and a reference-device performance
run still belong to the release process. See [OPERATIONS.md](OPERATIONS.md) for
commands and deployment configuration.

## Implemented release work

1. **Save recovery.** A revision-aware coordinator serializes writes, retries
   transient failures with bounded backoff, blocks stale revisions, and retains
   local drafts. The editor offers Retry, Save a copy, Download changes, and
   Reload, with explicit session-expiry and draft-storage failure messages. Hidden
   pages checkpoint active edits. Older responses cannot clear a newer active
   edit. Browser tests cover offline/online, temporary 503, expired session, two
   writers, full local storage, visibility changes, copy recovery, and reopen.

2. **Backups and migrations.** Transactional database migrations adopt existing
   databases and create account libraries. Document version 0 imports migrate to
   1 without changing connector IDs or manual bends; unknown future versions are
   rejected. Backup and restore CLIs verify live WAL snapshots, use private file
   permissions, retain verified snapshots, and refuse restore over an existing
   database. Docker Compose provisions persistent volumes and daily backups.
   Tests cover upgrade preservation, rollback, restore/restart, locks and disk full.

3. **Automatic release checks.** GitHub Actions runs types, unit tests, a build,
   Chromium/Firefox/WebKit acceptance, and the large-canvas benchmark. Pinned
   Playwright uses an isolated HTTPS server, temporary database and test accounts,
   with failure traces/screenshots. No external browser installation or real
   account credentials are required after the documented dependency installation.
   Compatible dependency updates resolve the npm audit findings.

4. **Account libraries.** Presets, hidden items and organization save to the
   authenticated account with revision checks, offline drafts, recovery controls
   and JSON export. Browser caches are account-scoped; adopting the old shared
   browser library requires an explicit import and ownership claim. Acceptance
   tests check another browser and two accounts sharing browser storage.

5. **Measured canvas performance.** Large scenes cull offscreen SVG nodes/cables,
   retain selected objects and cables crossing the viewport, and keep Fit based
   on complete geometry. SVG export temporarily renders all objects and exports
   the full world bounds. Draft serialization is deferred while typing/dragging.
   `benchmark:canvas` measures a 500-node / 2,000-distinct-cable fixture including
   pan, zoom, drag, bend editing, reconnect, autosave, serialization and heap.
   `benchmark:canvas:unculled` records the matching baseline. Results and budgets
   are in [PERFORMANCE_ROADMAP.md](PERFORMANCE_ROADMAP.md); local numbers are not a
   production SLA.

6. **Production diagnostics.** Structured request logs and response IDs omit
   private content. Readiness probes database writes; protected metrics track
   saves, conflicts, database latency/failures and safe client Worker/draft events.
   JSON request limits apply while streaming, including absent Content-Length.
   API acceptance checks enforce authentication, CSRF and revision boundaries.
   Health, real lock contention, disk-full rollback and restart/restore are tested.
   Docker and operations instructions include health and stale-backup checks.

## Remaining public 1.0 gates

7. **Finish account recovery for a public release.** Login, registration, secure
   sessions, CSRF checks, and per-IP authentication throttling exist. Add password
   reset, session revocation, and a clear account/data deletion flow. Verify
   throttling behind the actual proxy and test expired sessions during editing.
   **Done when:** users can regain access and leave the service without manual
   database intervention. Public signup may also need email verification;
   this depends on the intended release audience.

8. **Stabilize editing and exports across browsers.** Cover Chromium, Firefox,
   WebKit, keyboard-only use, and touch devices. Include direction changes,
   bidirectional patch sockets, cable reconnection, bending, focus/fit, import,
   read-only documents, and SVG export in the acceptance suite. Preserve the
   chosen behavior: changing I/O direction reverses the cable while both ends
   remain attached to the same ports, and existing cables do not block edits.
   **Done when:** a representative installation can be created, saved, reopened,
   edited, exported, and imported without losing topology or manual bends.

## Suggested sequence

Activate persistent deployment storage, backups and external monitoring; run a
restore drill and the performance harness on the intended reference device.
Complete account recovery and the remaining editing/touch acceptance cases before
a public 1.0 tag. Set the package version and publish release notes once those
gates pass. Collaboration, a routing rewrite, WASM and switching databases remain
later options rather than release prerequisites.
