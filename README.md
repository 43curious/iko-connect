# Iko Connect

Astro diagram editor with database-backed user accounts, private per-user projects, autosave, and deterministic orthogonal cable routing. Auto-align keeps allocated spaces contiguous, leaves two grid snaps between components, and organizes connected devices into audio, video, Ethernet, control, and power bands. Compact rows and locally packed category groups prevent stale positions or tall neighboring devices from creating empty gaps. Busy corridors expand at the 8px routing-lane pitch plus connector clearance. Routing prioritizes coherent parallel bundles and coordinated fan-out over independent shortcuts, separates categories, and protects elbows without changing manual waypoints or physical port order. Ethernet connectors on every component, including switches and patch bays, use a centered bottom rail with a horizontal Ethernet heading and numbered connectors.

## Commands

```sh
npm ci
npm run dev -- --background
npm test
npm run test:watch
npm run build
npx playwright install --with-deps
npm run test:browser
```

Development uses a local SQLite database at `.data/iko-connect.sqlite`. Override it with `IKO_DATABASE_PATH`. Production builds use Astro's standalone Node adapter. Run exactly one instance, with the SQLite file on a local persistent disk and daily backups (`npm run backup`); it cannot scale horizontally. See [One instance, one SQLite file](OPERATIONS.md#one-instance-one-sqlite-file) for what that means for deploys and when to move to a database server.

Use Node 24 or newer. [OPERATIONS.md](OPERATIONS.md) covers persistent Docker
deployment, scheduled SQLite backups, restoring to a fresh path, health checks
and private metrics. Database migrations apply transactionally at startup.
The eight release issues are implemented; deployment and device checks are
tracked in [RELEASE_1_0.md](RELEASE_1_0.md).

Autosave retries temporary failures and preserves revision conflicts as local
drafts, with Retry, Save a copy, Download and Reload controls. Component libraries
save to the account and follow it between browsers; old browser presets require
the library's **Import browser library** action. **Export library** keeps a JSON
copy. Large diagrams cull offscreen SVG elements while Fit and SVG export include
the complete diagram. Run `npm run benchmark:canvas` and
`npm run benchmark:canvas:unculled` to compare rendering on your reference device.

Routes:

- `/` — product landing page
- `/login/` and `/register/` — account access
- `/app/` — authenticated project workspace
- `/app/[id]/` — project editor
- `/app/library/` — reusable components and category organization
- `/view/[token]/` — read-only project link, available without an account
- `/forgot-password/` — request a password reset by email
- `/reset-password/[token]/` — choose a new password using an expiring link
- `/app/account/` — password, device sessions, and account deletion

## Account recovery and deletion

**Creating an account** sends a confirmation link by email. Until it is opened
and confirmed, the account only reaches a page that can resend the link or sign
out; links expire after 24 hours and unconfirmed accounts are removed after 7
days. Production servers need mail configured before anyone can register.

**Forgot your password?** on the sign-in page sends a single-use reset link that
expires after 30 minutes. Resetting or changing a password signs out every device
and invalidates all outstanding reset links. Reset requests give the same response
for existing and unknown addresses and are limited by client IP and email address.
Delivery uses SMTP, runs outside the request, and retries temporary failures.
Configure the variables in [.env.example](.env.example) before enabling recovery
on a deployment; [OPERATIONS.md](OPERATIONS.md) covers mail and proxy setup.

**Account** in the workspace lets users change their password, sign out every
device, or delete their account. Sensitive actions require their current password
and CSRF verification. Deletion also requires typing **DELETE** and removes all
projects, shared links, component libraries, reset links, and device sessions.
Known account drafts/caches in the current browser are cleared, and open tabs
stop saving and sign out. Other accounts' browser data is preserved. Downloaded
copies, other browsers' local copies, and retained backups are separate; operators
must honor deletion requests when restoring an older backup. Restores discard
device sessions and reset links so revoked sessions/links cannot be revived.

## Touch controls and acceptance

Drag blank canvas with one finger to pan; pinch with two fingers to zoom around
their center. A second finger cancels an in-progress edit before navigation.
Drag component headers to move them, and use Undo/Redo in the header. Tap a source
port and then a destination port to connect them. Tap a cable to inspect it, use
**Add bend** and tap free canvas to place a bend, or drag its endpoint handle to
reconnect it. Port-group **Actions** move groups between columns without dragging.
The sidebar starts collapsed on touch devices, ports have larger hit areas, and
read-only views allow navigation without changing project data.

`npm run test:browser` includes phone/tablet emulation in Chromium and WebKit as
well as the three desktop engines. Native taps cover ports, group moves,
bidirectionality, bends, saved/reopened topology, full SVG export, JSON opening,
viewer restrictions, and recovery forms. Chromium's native touch protocol also
checks pans, pinches, drag cancellation, pinch-during-drag, undo, and endpoint
reconnection. These are emulated-device checks; verify the same flows on the
physical phones/tablets used for the release.

## Read-only project links

Open a project, choose **Export → Create view link**, then copy the link or use
**Open view**. Anyone holding the link can pan, zoom, fit the diagram, highlight
cable types, and inspect cable connections. Editing controls, keyboard editing,
local draft recovery, library synchronization, and autosave are disabled. The
viewer loads the latest saved document on each visit/reload; the automatic/manual
routing mode is captured when the link is created.

Projects stay private until their owner creates a link. **Disable view link**
revokes future access immediately; creating another link generates a new token.
Deleting the project also revokes its link. Revocation cannot remove a diagram
already loaded by a visitor. View links use 256-bit random tokens, are excluded
from indexing and request logs, and their pages use `no-store` and `no-referrer`.

The editor sidebar loads separately, so shared viewers do not download its bundle
or the inspector/library management dependencies. The public landing page is
prerendered. Manual cables reuse unchanged paths during editing, and component
geometry measures ports in a single batch. See [PERFORMANCE_ROADMAP.md](PERFORMANCE_ROADMAP.md)
for measurements and `npm run benchmark:geometry` for the high-port-count case.

## Interface

The homepage, accounts, workspace, library, and editor share a neutral shadcn/ui design system. React primitives live in `src/components/ui/`, with tokens in `src/styles/design-system.css` and configuration in `components.json`. Server-rendered forms reuse `buttonVariants` and the same input tokens. Library search includes category/source filters; modal editing keeps changes local until Save. The editor separates Library, Project/Inspector, and Export tabs without changing diagram or routing data.

Each port group in the inspector and library has a **Bidirectional** checkbox for patch sockets that accept signals in either direction. Moving a checked group changes its physical face while retaining that capability. Cable direction follows I/O changes while both ends stay attached to the same ports. Manual bend coordinates are preserved in reversed travel order, and the port and cable changes share one undo/redo entry.

`npm run test:browser` is the self-contained Chromium/Firefox/WebKit release suite;
it uses disposable test accounts, an isolated database and HTTPS. GitHub Actions
runs types, unit tests, build, acceptance and the performance guard. Older optional
scripts remain available for additional manual acceptance: `check-design-system`,
`check-library`, `check-workspace`, `check-routing`, and `check-manual-routing` in
`scripts/`. These older scripts require `IKO_CHECK_EMAIL`, `IKO_CHECK_PASSWORD`,
`IKO_CHECK_URL`, and optionally `PLAYWRIGHT_MODULE` / `IKO_CHECK_SCREENSHOTS`.

## Routing

`src/components/canvas/geometry.ts` implements deterministic ConnectCAD-style schematic routing. Automatic output-to-input connections use 28px screen-space leads and a centered horizontal–vertical–horizontal run. Reversed connections use a deterministic lane above or below their endpoint devices. Routing geometry contains only orthogonal points and SVG `M`, `H`, and `V` commands. The canvas and SVG export display gently rounded elbows without changing those points. Stable 8px lanes prevent shared cable runs. Matching horizontal corridors are planned together with a staggered trunk bank or common upper/lower detour; a bundle is accepted only when every cable passes the normal clearance checks. Device-order ties follow the connected ports, avoiding unnecessary fan-out crossings. Complex corridors and other connector faces retain the collision-aware A* fallback. Fit includes rendered cable bounds so outer bundle rails remain visible.

Click a cable (or select it with Enter/Space) to immediately show its editable route. Double-click a cable to insert a bend. Drag circular bend handles to move bends or arrow handles to shift entire straight segments in the indicated direction. **Add bend** previews the route under the pointer before you click to place a pin beside the nearest segment. Focus a handle and use arrow keys for 8px adjustments or Delete/Backspace to remove it; Double-click a bend or use **Remove bend** to remove it. Newly inserted bends receive keyboard focus. Click away, close connection details, or press Escape to finish. Changes are kept; **Clear bends** clears the pins (**Reset to automatic** when automatic routing is enabled). Existing automatic corners are pinned on the first change, while subsequent edits preserve the other manual pins exactly. The cable follows the drag in manual mode; automatic mode shows a dashed guide. Escape cancels placement or the current drag while keeping the cable selected. Drag previews are temporary and each completed drag makes one undo entry; cancellation makes none. Pins save with the project and remain fixed when devices move or Auto align is used. Read-only documents cannot edit routes, and SVG exports omit editing handles.

**Automatic routing is off by default.** The switch beside the zoom controls explicitly opts into the routing Worker, obstacle avoidance, bundling, and automatic detours. With it off, cables draw directly through the chosen pins, retaining collinear pins and deliberate returns; unedited cables use a simple orthogonal starter path. Components and other cables can be crossed in this mode. The preference is browser-wide and persists locally across refreshes, not in the project/export; manual pins still save with the project. Turning routing back on does not alter the pins.

To reconnect existing circuits, drag a cable body (the nearer endpoint moves) or drag its circular endpoint handle onto a compatible port or component. Drag a selection box across cables on blank canvas, or Shift/Ctrl/⌘-click cables, to select a batch. Dragging any selected cable/end moves that side of the whole batch. Destination ports follow the existing socket order starting at the dropped port; a component-body drop previews the nearest valid starting port. Shared output sockets keep their fan-out. Incompatible, occupied, or insufficient sockets reject the entire operation without replacing other circuits. Cable IDs, labels, opposite endpoints, and absolute manual bends stay unchanged; the complete move is one undo step. Escape, pointer cancellation, or dropping on blank canvas makes no connection changes. Keyboard users can activate an endpoint with Enter/Space, then activate the destination port (batch controls also offer **Reconnect sources/targets**). Middle-button/Space dragging still pans. SVG exports omit all selection/reconnection handles and previews. `scripts/check-cable-reconnection.mjs` covers this flow.

With automatic routing on, manual routes use the existing collision-aware router between absolute world-space `waypoints`; the automatic algorithm is unchanged. A blocked pin is not silently moved: the editor shows a warning and a dashed editing guide so it can be repaired. Runs between adjacent, aligned pins can be shifted as a unit; endpoint stems and crossing hop-overs are not editable.
