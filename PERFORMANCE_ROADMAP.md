# Routing performance roadmap

Collision-aware routing runs in a persistent Web Worker. Routing uses world-space geometry, is deferred while dragging, and ignores pan/zoom changes. Collision-free straight and Manhattan-optimal L/Z candidates bypass A*. Congested routes use deterministic A* on dense or sparse rectilinear tracks.

## Implemented safeguards and infrastructure

1. Exact golden fixtures for dense obstacles, shared terminals, manual waypoints, crossings, and unroutable results.
2. Independent routing invariant validation covering components, horizontal and vertical lane spacing, overlaps, crossing turns, endpoints, directions, waypoints, and crossing reports.
3. Worker and main-thread telemetry for queueing, coalescing, scene construction, routing, round-trip latency, and stale results.
4. Persistent Worker reuse with monotonic request IDs and stale-result rejection.
5. Trailing request coalescing with at most one active and one latest pending request.
6. Worker-side obstacle-scene caching keyed by effective component geometry and clearance.
7. Development-only final route validation, removed from production bundles.
8. Per-request search counters (searches, expanded states, queue peak, collision queries, straight/L/Z fast paths, sparse searches, dense fallback attempts, and time by envelope, edge, pass, and crossing mode). Run `npm run benchmark:routing` to compare fresh and reused scenes. Golden fixtures and routing invariants must still pass.
9. Progressive local, 2000px-neighbourhood, and whole-scene envelopes, with padding calculated from local obstacles and occupancy. Collision queries always inspect the full scene.
10. Sparse rectilinear A* above 16,384 estimated grid cells, using terminal coordinates, obstacle boundaries and cable-clearance tracks. Failed legs retry dense A* only for envelopes up to 65,536 cells, avoiding unbounded dense searches on large diagrams.
11. Connector-direction guards, crossing clearance inside sparse arcs, minimum straight runs between bends, and final self-collision checks. Manual waypoints and shared-terminal golden routes are preserved.
12. Atomic bundle-first planning for categorized horizontal corridors: staggered trunk banks, coordinated upper/lower detours, nested return rails, and normal clearance checks for every member. Independent shortcuts do not split a successfully planned bundle; blocked skeletons fall back to A*.
13. Gently rounded display elbows retain orthogonal routing data. Fit includes the rendered cable bounds and refits after auto-align's Worker response, preventing outer rails from being clipped.

## Measured result

An alternating three-sample comparison on the representative 18-component, six-cable scene reduced the median from 1,641ms to 75ms (about 22x faster). Expanded states fell from 1,383,877 to 54,337; obstacle queries fell from 4,989,012 to 39,444. Both versions routed every cable, reported eight crossings, and produced a total Manhattan length of 7,888px. These are local benchmark results, not a production SLA.

The collision cache remains capped at 20,000 entries. Earlier experiments with larger caches or continued reads after saturation did not improve runtime; reducing the search graph is the optimization, not increasing cache memory.

Regression checks cover remote-component independence, L/Z shortcuts on all connector faces, detours beyond 2000px, off-grid waypoints, wider lane spacing, sparse crossings, deterministic congested scenes, and the original exact golden fixtures.

## Auto-align performance

Auto-align indexes space membership and incident edges once per operation, caches component dimensions and connected-port offsets, and calculates neighbor scores once per column sort. Stable layouts stop before redundant space-packing passes. Caches are operation-local, so later component edits cannot reuse stale geometry.

Before category-aware layout was added, alternating seven-sample local benchmarks measured:

| Scene | Components / cables | Before median | After median |
| --- | --- | --- | --- |
| High-port-count hub | 257 / 256 | 104.6ms | 5.7ms |
| Dense layered graph | 160 / 1,680 | 93.3ms | 8.4ms |
| Forty allocated spaces | 400 / 750 | 15.8ms | 5.3ms |

The initial optimization preserved the original position-and-order fingerprints. Category-aware layout and subsequent compact packing intentionally change layout fingerprints; legacy unclassified routing goldens remain unchanged. Ethernet-switch spacing rounds column pitch upward before snapping, fixing gaps smaller than two grid snaps. Reordered but unmoved components no longer create undo entries or invalidate cable routes; manual waypoints remain untouched.

Run `ALIGN_BENCH=1 npx vitest run src/store/autoAlign.test.ts --reporter=verbose --silent=false` to measure alignment. Regression tests cover layout fingerprints, cached port calculations, feedback cycles, missing endpoints, switch spacing, final space-offset snapping, and undo/redo.

## Categorized cable channels

Auto-align orders audio, video, Ethernet, control, and power bands across rooms, while packing category groups locally so tall neighboring devices do not force empty gaps. Components follow their connected cable category and peer ordering; mixed devices use their dominant connected family without modifying physical port order. Dante remains audio, while NDI-labelled presets are treated as video. Component and inter-room corridors widen with the number of cables crossing them.

Categorized routes retain 8px spacing within bundles and reserve at least 24px between different families. Manual waypoint routes are reserved first on every pass. A 24px bend penalty favors clean trunks over short zigzags, and opposing north/south ports receive vertical lead clearance during alignment. Categories travel through the Worker request and participate in route-cache validation; obstacle, endpoint, overlap, and manual-waypoint protections remain in force.

`src/graph/cableChannels.test.ts` checks shared room bands, direct audio/video runs, clean Ethernet bends, same-category bundles, category spacing, busy room corridors, mixed devices, Worker equivalence, manual-route priority, and undo/redo. Legacy unclassified routing golden fixtures are unchanged. Latest five-sample port-ordered alignment medians were 6.5ms (hub), 13.7ms (layered), and 7.2ms (forty rooms); these are local observations, not an SLA.

Compact alignment packs rows before translating them toward cable anchors. Even median ties choose the closest current column position, preventing repeated alignment from drifting a fan-out diagram. A ten-cable corridor now reserves 144px instead of 264px. Categorized cable clearance includes finite segment ends and elbows, while shared connector stems still permit fan-out; unsafe fixed waypoints report `unroutable` rather than being moved. `src/graph/compactAlignment.test.ts` covers old empty gaps, tall mixed-signal devices, repeated alignment, corridor sizing, crowded turns, independent validation, and Worker equivalence.

Component-order ties now use operation-local connected-port offsets, not old positions. `src/graph/cableBundles.test.ts` checks uniform trunk banks, whole-bundle obstacle detours (including individually clear shortcuts), return circuits, family boundaries, pinned manual circuits, port-ordered fan-out, rounded display paths, and Worker equivalence. `scripts/check-routing.mjs` checks a rendered 16-cable bundle, Fit margins, auto-align, undo/redo, autosave, and reload; supply `IKO_CHECK_EMAIL`, `IKO_CHECK_PASSWORD`, and an installed Playwright module via `PLAYWRIGHT_MODULE` if needed. `IKO_CHECK_SCREENSHOTS` optionally captures the result.

The bundle planner tries a centered trunk bank and shared upper/lower rails; winding corridors and incompatible port permutations still use independent A*. Dominant-family bands are a layout heuristic, not a guarantee that arbitrary mixed-device or cyclic graphs can be drawn without crossings. Joint port-aware layout remains deferred; impossible routes still report `unroutable` rather than rendering an unsafe overlapping path.

## Large-canvas browser baseline (2026-10-08)

`npm run benchmark:canvas` runs a reproducible 500-device / 2,000-distinct-cable
scene (752,688 JSON bytes) in pinned Chromium. Each device has five input and
five output sockets; four circuits per device are connected and a spare socket
is used to test reconnection. Routing is manual. Automatic routing remains
covered by the separate routing benchmarks and golden fixtures.

`npm run benchmark:canvas:unculled` repeats the same interactions with viewport
culling disabled. The fixture checks pan, zoom, node drag, keyboard bend editing,
keyboard endpoint reconnection, autosave, JSON/storage work and browser heap.
The current local observations on this ARM64 Mac, Node 26.10, Chromium 153,
headless at 1280×720 were:

| Measurement | All objects rendered | Viewport culling |
| --- | ---: | ---: |
| Load + first visible device | 555 ms | 395 ms |
| 60 pan moves | 3,089 ms | 1,255 ms |
| 12 wheel zoom events | 1,079 ms | 781 ms |
| 30 node drag moves | 1,287 ms | 606 ms |
| One keyboard bend edit | 109 ms | 49 ms |
| Endpoint reconnect | 302 ms | 118 ms |
| Autosave observed after reconnect | 1,915 ms | 1,904 ms |
| JSON stringify / local storage write | 0.4 / 0.4 ms | 0.5 / 0.5 ms |
| Frame interval p95 | 16.8 ms | 16.7 ms |
| JS heap at final snapshot | 109.8 MB | 34.5 MB |
| SVG elements at final snapshot | 26,020 | 628 |

These are single local observations, not repeated medians or a production SLA.
Interaction times include Playwright command delivery and render/automation
waits; heap is an end-of-run snapshot rather than a peak. Autosave includes the
1.2-second debounce and polling. Culling reduced DOM/memory and interaction work;
the original frame rate was already near 60 fps. Run the harness repeatedly on
the intended reference machine before setting tighter user-facing budgets.

CI uses broad catastrophic-regression guards: p95 frame interval below 250 ms,
heap below 150 MiB, and fewer than 6,000 SVG elements in the culled fixture.
The target on the reference machine is p95 at or below 33 ms, heap below 100 MiB,
and JSON plus draft writes below 10 ms; tighten CI only after stable runner data.
Reports are attached to Playwright results. Unit and browser regressions verify
crossing cables, selected objects, full-geometry Fit and complete SVG exports.
The export renders the full diagram only while taking its snapshot, then restores
culling. Active typing/dragging marks saves dirty without serializing each event;
commits and visibility/page-hide checkpoints store the latest document.

## Performance and sharing audit (2026-11-15)

The main remaining costs were repeated per-socket scans while constructing
component geometry, rebuilding unchanged manual paths during edits, and loading
the editor sidebar for read-only viewing. Geometry now groups sockets once per
component, manual paths retain their identity until endpoints/directions/pins
change, and the memoized sidebar loads through a separate dynamic import.
The public landing page is prerendered instead of rendered on every request.

`npm run benchmark:geometry` measures 40 components with 256 ports each. Seven
samples after warmup reduced the median geometry-index construction time from
51.2 ms to 1.8 ms, about 28× faster. Differential tests compare every socket with
the existing individual geometry calculation across mixed signals, aliases,
groups, compact devices, patch bays, and switches. A 2,000-cable cache test moves
one endpoint and changes one set of bends, verifying that only those two routes
are rebuilt. Routing goldens and independent geometry invariants still pass.

The same 500-device / 2,000-cable browser harness on this ARM64 Mac, Node 26.13.1,
pinned Chromium, 1280×720, recorded:

| Measurement | Before audit | After audit |
| --- | ---: | ---: |
| Load + first visible device | 331 ms | 285 ms |
| 60 pan moves | 1,457 ms | 1,142 ms |
| 12 wheel events | 766 ms | 788 ms |
| 30 node drag moves | 594 ms | 594 ms |
| One keyboard bend edit | 50 ms | 48 ms |
| Endpoint reconnect | 125 ms | 117 ms |
| Autosave observed after reconnect | 1,911 ms | 1,904 ms |
| Frame interval p95 | 16.8 ms | 16.8 ms |
| Final JS heap snapshot | 39.8 MB | 16.7 MB |
| SVG elements at final snapshot | 628 | 628 |

Browser values are individual local observations, not repeated medians or an SLA.
Playwright delivery/waits dominate some interactions, and heap snapshots vary
with garbage collection; the small zoom difference is not evidence of a material
regression. The deterministic gains are reduced geometry work, unchanged-route
reuse, and excluding sidebar code from the viewer.

The harness now also opens the saved large diagram anonymously. Its read-only
view loaded in 262 ms and fetched 342,190 bytes of minified JavaScript versus
465,150 in the editor, 26% less. These are decoded resource bytes, before proxy
compression. Sharing acceptance tests in Chromium, Firefox, and WebKit verify
that viewers do not load the sidebar/library or a manual-mode routing Worker,
do not save or recover local drafts, and cannot edit using keyboard or pointer
gestures. Owner checks, CSRF, saved updates, revocation, migration, and backup
restoration are covered. A WebKit Backspace history-navigation issue found during
the audit is fixed by suppressing editing shortcuts in the viewer.

The dependency audit is clean after compatible updates to Astro, its Node
adapter, and affected transitive packages. Read-only pages use `no-store` and
`no-referrer`; link tokens are redacted from request logs. Account recovery,
deletion, and automated mobile acceptance are now implemented as described in
[RELEASE_1_0.md](RELEASE_1_0.md). Enable compression at the production HTTPS
proxy as described in [OPERATIONS.md](OPERATIONS.md).

## Account and touch release work (2026-11-15)

Recovery, password changes, session revocation and deletion stay on the server;
only cache cleanup/deletion notifications run in the editor. Scrypt runs before
taking write locks, and password replacement plus session/reset revocation commit
together. Reset mail runs asynchronously with bounded concurrency/retries; client
responses do not wait for SMTP. Account forms are limited before password work.

Touch navigation uses animation-frame updates and viewport transforms without
rerouting cables. A second finger cancels the current drag before pinching, and
pointer cancellation restores the transaction without adding undo entries.
Larger port hit shapes render only for coarse pointers, preserving desktop DOM
counts. Existing routing data, worker behavior, lane spacing and manual bend
constraints are unchanged. Acceptance now includes mobile Chromium, iPhone
WebKit and iPad WebKit emulation alongside all three desktop engines.

`npm run test:browser` passes 56 scenarios; the large-canvas performance case
runs separately with `npm run benchmark:canvas`. Physical-device gestures,
production mail delivery and the real HTTPS proxy still require deployment
checks; local emulation cannot certify those environments.

Three local production-build canvas runs after these changes recorded editor
load times of 278–492 ms (303 ms median) and viewer load times of 271–294 ms
(277 ms median). Frame p95 remained 16.7–16.8 ms, with 628 editor SVG elements.
Heap snapshots ranged from 29.9 to 94.6 MB depending on garbage collection.
The viewer fetched 346,208 JavaScript bytes versus 469,329 in the editor, still
26% less. All existing performance guards passed. These are local measurements,
not an SLA or a physical-device result.

## Higher-risk ideas intentionally deferred

- Affected-route rerouting with fixed occupancy.
- Numeric or typed-array A* rewrites.
- Numeric occupancy indexes.
- Parallel routing-order passes.
- WASM rewrites.

These should only be reconsidered after profiling and must remain byte-for-byte compatible with the golden fixtures unless a route-quality change is explicitly approved. Sparse-track refinement is also deferred for unusual geometry requiring a dense envelope larger than 65,536 cells.

## Quality constraints

Any future optimization must preserve obstacle clearance, horizontal and vertical lane spacing, endpoint direction, manual waypoints, deterministic output, strict crossing behavior, and explicit unroutable results.
