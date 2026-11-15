# Iko Connect: path to 1.0

The eight issues below are implemented in the repository. Deployment activation,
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

7. **Account recovery and deletion.** Configurable SMTP sends 256-bit, hashed,
   expiring, single-use reset links with uniform responses and IP/email limits.
   Sending happens outside the response and retries transient failures. Password
   replacement invalidates all sessions and outstanding resets atomically. Account
   settings support password changes, sign-out-all, and deletion with current
   password, CSRF and a typed confirmation. Deletion cascades to projects, view
   links, libraries, sessions and resets, clears known browser caches, and notifies
   open tabs to stop saving. Tests cover expiry, replay, concurrent consumption,
   cross-account preservation, SMTP retry, proxy rate limits, the complete browser
   lifecycle and backup token revocation. See [OPERATIONS.md](OPERATIONS.md) for
   SMTP, trusted proxy, retention and restore configuration.

8. **Mobile editing and browser acceptance.** Chromium, Firefox and WebKit
   acceptance includes account and sharing flows. Phone/tablet Chromium/WebKit
   emulation adds native taps for connections, bidirectional group moves, manual
   bends, save/reopen, SVG export, JSON opening and read-only views. Chromium's
   native multi-touch protocol verifies pan, pinch, drag cancellation,
   pinch-during-drag, undo and endpoint reconnection. Touch devices start with a
   collapsed sidebar, larger socket hit areas and accessible Undo/Redo. A second
   finger cancels active edits before navigation; pointer cancellation rolls back
   the active transaction. Existing routing goldens and topology tests still pass.

## Deployment and physical-device release checks

Configure the canonical HTTPS origin, mail credentials, sender/domain records,
proxy header replacement, persistent storage, backups and external monitoring.
Test actual email delivery and rate limits through the deployed proxy, run a
restore drill honoring post-snapshot deletions, and run the performance harness
on the intended reference device. Automated emulation does not replace checking
Safari/Chrome on the actual phones and tablets used for release, especially
pinch gestures and OS file pickers/downloads. Decide whether the intended public
signup audience also requires email verification; it is not part of these flows.
Set the package version and publish release notes once these deployment/device
checks pass. Collaboration, routing rewrites, WASM and a database switch remain
later options rather than release prerequisites.
