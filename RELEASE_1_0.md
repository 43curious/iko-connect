# Iko Connect: path to 1.0

This is a prioritized assessment of the current repository, not a claim that the
items below have been implemented. The immediate priority is protecting users'
work and making releases repeatable. Performance work should follow measured
browser bottlenecks; routing already has a Worker, caches, bundling, and benchmarks.

## Release blockers

1. **Finish save recovery and conflict handling.** `Canvas.tsx` already serializes
   saves, keeps local drafts, detects revision conflicts, and retries when the
   browser comes online. Add retries with backoff for transient server errors,
   actionable session-expiry handling, and explicit Retry / Save a copy / Reload
   choices. Checkpoint drafts when the page becomes hidden, including active
   edits, and expose failures to store a local draft. Page lifecycle handling
   should account for background timer throttling documented in the
   [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API).
   **Done when:** offline edits, a temporary 503, an expired session, two tabs,
   storage exhaustion, and closing during an edit all have browser tests that
   demonstrate recovery without silently overwriting another revision.

2. **Add backups, restore drills, and migrations.** `src/server/db.ts` creates
   tables at startup; `projects.schema_version` is currently written as 1.
   Introduce tracked database migrations and explicit document migrations, with
   old project/export fixtures. Configure persistent production storage and
   scheduled backups using a supported
   [SQLite backup mechanism](https://www.sqlite.org/backup.html).
   **Done when:** a backup restores onto a fresh deployment, an upgrade retains
   accounts/projects, and older files import without losing ports or bends.

3. **Make release checks automatic.** Unit tests and build checks pass, but this
   repository has no checked-in CI workflow. Browser scripts rely on supplied
   credentials and an externally available Playwright installation. Pin the
   browser test dependency, provision an isolated test database/user, and run
   type checks, unit tests, builds, and critical browser flows in CI. Follow
   [Playwright's CI setup](https://playwright.dev/docs/ci).
   **Done when:** a clean checkout can run the checks without a developer's
   browser setup or production account; failures retain traces/screenshots.

4. **Make the component library durable and account-specific.** Library presets,
   hidden components, and category organization currently live in browser-wide
   `localStorage`, although projects are stored per account on the server. Add
   account-backed library persistence and a migration/import for existing local
   libraries; retain offline recovery and provide a library export.
   **Done when:** presets follow a user to another browser and accounts sharing a
   browser do not share private presets unintentionally.

## Performance and reliability work

5. **Measure and reduce browser work on large diagrams.** `Canvas.tsx` renders all
   nodes and cables; components are already memoized and geometry is cached.
   Profile pan, zoom, component drag, bend editing, reconnection, and autosave on
   representative scenes up to the supported 500-node / 2,000-cable limits,
   within the 2 MiB document limit. Add viewport culling if SVG rendering dominates,
   and throttle draft serialization if storage/JSON work dominates. Keep selected
   handles, crossing cables, Fit, and complete exports correct when culling.
   **Done when:** reference-device frame-time, interaction latency, memory, and
   routing baselines exist, with documented budgets and repeatable regression
   comparisons. The small-scene routing improvement in `PERFORMANCE_ROADMAP.md`
   is useful evidence, not a large-diagram or production guarantee.

6. **Make production failures diagnosable.** Add structured server error/request
   logs, a health/readiness endpoint, and monitoring for failed saves, revision
   conflicts, database latency, and Worker failures. Check request size limits
   even when Content-Length is absent, and test authorization/CSRF through the
   deployed API. Exercise disk-full, database contention, and server restart
   scenarios. Keep credentials and project contents out of logs.
   **Done when:** a failed save can be traced and an unhealthy deployment is
   detected without reproducing the issue in a user's browser. Keep SQLite for a
   single-instance deployment; revisit database architecture if load measurements
   or deployment requirements justify it.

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

Save recovery and CI first; backups/migrations and library persistence next;
then measured browser performance and production monitoring. Complete account
recovery and browser/export acceptance before a public 1.0 tag. Set the package
version and publish release notes only after these gates pass.

Collaboration, a routing-engine rewrite, WASM, and changing databases are later
options, not prerequisites for 1.0. Extract save coordination and canvas gesture
handling into smaller modules when implementing the related work, rather than
doing a broad refactor without a concrete behavior to verify.
