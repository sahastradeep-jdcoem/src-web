# SRC JDCOEM — Production-Grade Engineering & Development Rules

> **Mandatory Standard**: Every feature, UI element, and data flow in this codebase must function with the reliability, resilience, and polish of a Tier-1 production web application. Half-baked implementations, non-functional UI buttons, silent data loss, and unverified mock behavior are strictly prohibited.

---

## 1. The Core Invariant: "Every Feature Must Actually Work"

1. **No Phantom UI**:
   - Never add a button, dropdown, input, toggle, or modal that does not perform its full real-world lifecycle.
   - If a button says "Save", "Import", "Export", "Crop", "Delete", or "Switch", it **must**:
     1. Validate input cleanly with user feedback.
     2. Persist the change immediately to local cache (`localStorage`) and enqueue cloud sync (`Firestore`).
     3. Dispatch standard custom events so all open tabs and components react instantaneously.
     4. Maintain state across full page refreshes (`Ctrl+R` / `F5`).
     5. Handle errors gracefully without silent failures or crashing the component tree.

2. **The 3-Step Verification Gate (Definition of Done)**:
   Before any task is considered complete, you must verify:
   - **Step 1 — Build Gate**: Run `npm run build` to confirm 0 TypeScript, Lint, and Webpack errors.
   - **Step 2 — Refresh & Persistence Gate**: Any data saved or modified must remain intact after a hard browser refresh and across tenure/tab switches.
   - **Step 3 — Public vs. Admin Consistency Gate**: Changes made in `/admin` must reflect immediately on the corresponding public pages (`/about`, `/team`, `/clubs`, `/events`, etc.).

---

## 2. Data Architecture & Storage Invariants

1. **The 5MB Browser LocalStorage Quota Rule**:
   - Browsers enforce a strict **5MB origin quota** on `localStorage`.
   - **NEVER** write raw, uncompressed camera photos, DSLR captures, or multi-megabyte canvas exports directly into `localStorage`. This throws a fatal `QuotaExceededError` that silently aborts data saving.
   - **Mandatory Compaction**: All images saved to stores or cached locally must pass through auto-compaction (e.g., `compactCouncilDataset`, `compactPillarsDataset`, `compactClubDataset`):
     - **Avatars / Portraits (1:1 and 4:5)**: Max width/height 600–800px, WebP quality 0.85–0.90 (~25KB–45KB).
     - **Hero / Banners (16:9 and 21:9)**: Max width 1600px, WebP quality 0.88 (~70KB–120KB).
   - Always wrap `localStorage.setItem` in a `try / catch` block and provide auto-compaction recovery if a quota notice occurs.

2. **No Silent Data Stripping**:
   - The sync engine must never wipe user data without replacement.
   - The `MAX_SAFE_BASE64_LENGTH` threshold must accommodate properly compacted WebP images (minimum 350,000 bytes) so legitimate user-uploaded photos are never replaced with empty strings (`""`).

3. **Instant Cloud Synchronization Invariant (Zero-Latency Cloud Sync)**:
   - **All data must be instantly synced to the cloud upon every user action**:
     - Never delay, defer, or batch cloud writes until navigation or page unmount. The exact millisecond an edit, creation, deletion, import, or reorder occurs, it must immediately write to Firestore.
     - **Parallel Dual-Write Architecture**:
       1. **Instant Local Cache Write (0ms)**: Write immediately to `localStorage` and dispatch `window.dispatchEvent` so all local components and open browser tabs update with zero perceived latency.
       2. **Instant Direct Cloud Write (Firestore)**: Simultaneously execute a direct non-blocking write to Firebase Cloud Firestore via `saveSiteContentToFirestore(collection, sanitized)`.
       3. **Atomic Resilience & Retry Queue**: In the same operation, enqueue the sanitized payload into the persistent `enqueueCloudWrite` queue so that if the user's connection drops or fluctuates, writes are guaranteed to be retried automatically with zero data loss.
   - **Real-Time Multi-Device Reflection (Single Multiplexed Listener)**:
     - Stores must hydrate synchronously from `localStorage` (`getStored*()`) for 0ms initial render and attach a **single** multiplexed Firestore listener (`subscribeToSiteContent` / `subscribeTo*`) so cloud changes reflect immediately across all active sessions.
     - **Never** call `sync*FromFirestore()` or `getAll*FromFirestore()` on mount when `subscribeTo*()` is already attached on the same surface (prevents 2× cold-load reads).
     - Standalone `sync*FromFirestore()` calls must enforce the 60s session freshness guard (`isSessionSyncFresh` / `markSessionSynced` in `dataSyncEngine.ts`).

4. **Data Integrity & Field Preservation**:
   - When updating an object in a store or admin form, **never drop optional fields**.
   - If a pillar, member, or club has `email`, `linkedin`, `quote`, `bio`, `order`, or custom properties, every mapper, form, and modal must preserve them:
     ```typescript
     avatar: editingMember.avatar || p.avatar,
     linkedin: editingMember.linkedin ?? p.linkedin ?? "",
     ```

5. **Cloud-Authoritative Dataset Invariant (Zero Deletion Resurrection)**:
   - For all entity collections (`council`, `events`, `clubs`, `tenures`, `listings`, `users`), **remote Firestore state is strictly authoritative for the presence, order, and deletion of records**.
   - Sync engines (`reconcileArrayDatasets`, `mergeRemoteUsers`) must merge per-field edits (such as active image crops) only for items that exist in the remote array.
   - Sync engines must **NEVER** iterate through `localList` and append "local-only" items that are absent from remote. Deleting an item in Firestore must unconditionally delete it from client caches.
   - Initial seed datasets (`mockEvents`, `adminCouncilMembers`, `DEFAULT_REGISTERED_USERS`) must be updated when official rosters change so offline cold-starts never render obsolete historical rosters.

6. **Zero Passive Cloud Write-Backs (No Mount/Auth Overwrite Loops)**:
   - Client-side page mounts, render hooks, and passive listeners (`subscribeToAuth`, `useEffect`) must **NEVER** write data back to Firestore (`saveSiteContentToFirestore`, `saveUserProfileToFirestore`, `saveRegisteredUser`).
   - Cloud mutations are strictly permitted **ONLY** on explicit, deliberate user interactions (clicking a "Save" button, submitting a form, toggling a status).
   - Dynamic client-side role resolution (`resolveDesignationByBtId`) is for visual badging fallbacks only and must never overwrite authoritative user profiles stored in Firestore.

---

## 3. Image Upload & Cropping Studio Standards

1. **Zero-Latency Optimistic State Update**:
   - When an admin selects or crops an image, **do not block form submission** on cloud storage network latency.
   - Immediately optimize the image locally to a high-density WebP data URL and fire `onUrlChange(immediateOptimizedUrl)` in `< 50ms`.
   - The admin can click "Save Changes" at any second, and their new image is guaranteed to persist.
   - In the background, upload the original asset to Firebase Storage and promote the URL to the permanent CDN URL when complete.

2. **Canvas Export Sizing**:
   - Always dimension canvas exports to the actual requirements of the component.
   - Never generate 4K/2K canvases for small avatars or card portraits.
   - Always set `crossOrigin="anonymous"` on image elements before canvas operations to avoid CORS canvas tainting (`SecurityError`).

3. **Next.js `<Image />` Display Invariant**:
   - Dynamic user-uploaded assets (Base64 data URLs, blob URLs, and external domains) must always include `unoptimized={true}` on Next.js `<Image />` components:
     ```tsx
     <Image
       src={avatarUrl}
       alt={name}
       fill
       unoptimized={true}
       className="object-cover"
     />
     ```
   - This eliminates 400 Bad Request image optimizer errors and broken image icons.

---

## 4. Draft vs. Live Security & Visibility Rules

1. **Strict Public Isolation**:
   - A tenure, event, or council marked as **Draft** (`isLive: false` or `status: "draft"`) must **NEVER** appear on public client pages.
   - Public pages (`/team`, `/about`, `/events`, `/archive`) must query only live, published datasets:
     ```typescript
     const visibleTenures = tenures.filter((t) => t.isLive && t.status === "live");
     ```
   - Draft tenures and unreleased items may only be viewed, edited, and previewed inside `/admin/*` after admin authorization.

2. **Tenure Versioning & Cloning**:
   - When copying or importing positions from past tenures into a new tenure:
     - Retain all hierarchical ordering, position titles, departments, and structure.
     - Clear past appointees' personal details (photos, contact info, names) if "Clean Appointees" mode is selected.
     - Save the new draft tenure immediately to both `localStorage` and Firestore draft collections (`src_draft_council_${tenureId}`) so refreshes do not revert the import.

---

## 5. UI/UX & Responsive Design Rules

1. **Visual Hierarchy & Layout Rhythm**:
   - Follow the established JDCOEM color palette:
     - **Primary Navy**: `#17458F`
     - **Vibrant Accent Orange**: `#E78023`
     - **Neutral Surfaces**: Slate-50, Slate-100, Slate-200, White
     - **Text Hierarchy**: `#0F172A` (Headings), `#334155` (Body), `#64748B` (Muted/Meta)
   - Every interactive element (buttons, cards, inputs) must provide explicit `:hover`, `:focus-visible`, and `:active` states.

2. **Form Validation & User Feedback**:
   - All admin forms must provide immediate visual feedback on save:
     - Button states: `Saving...`, `Saved!`, and `Upload in progress...`.
     - Toast notifications confirming success or explaining errors.
   - Never leave an admin wondering if a button click did anything.

3. **Mobile-First Responsiveness**:
   - All modals, cards, grids, and tables must be tested on mobile viewport widths (360px–420px) as well as desktop (1024px–1440px).
   - Modals must fit within mobile viewports with smooth `overflow-y-auto` scrolling and touch-accessible tap targets (minimum 44x44px).

---

## 6. Code Quality & Maintenance Protocol

1. **Zero Warnings / Zero Broken Types**:
   - No `any` type escapes when proper domain models exist in `@/types`.
   - Maintain documentation integrity: do not delete architectural comments or domain reasoning.
2. **Git Commit Discipline**:
   - Every commit must follow Conventional Commits format:
     - `feat(...)`: New user-facing capabilities
     - `fix(...)`: Bug fixes and reliability repairs
     - `perf(...)`: Firestore quota, caching, and performance optimizations
     - `refactor(...)`: Architectural hardening and cleanup
     - `docs(...)`: Documentation and rule updates
   - Never leave uncommitted or unstaged changes after concluding a development task.

---

## 7. Event Hierarchy & Polymorphic Engagement Engine Standards

1. **Dynamic Parent-Child Festival Hierarchy (Zero Hardcoding)**:
   - **Never hardcode festival or competition names** in application logic or views.
   - Any event can be an **Umbrella Festival** by toggling `isParentFest: true`.
   - Sub-competitions or segments must link dynamically via `parentEventId`, `parentEventSlug`, and `parentEventName`.
   - Parent event detail pages (`/events/[slug]`) must automatically query child events and render a dedicated lineup grid (`Competitions Under [Event Name]`).
   - Sub-event pages must render dynamic parent breadcrumb badges (`🎪 Part of [Parent Name]`), isolated custom Q&A forms, and distinct delegate passes (`PASS: [SUB-EVENT] — [PARENT EVENT]`).
   - In `/admin/registrations`, selecting an Umbrella Festival must aggregate registrations across all its sub-events, while selecting a specific sub-event must isolate registrations and format custom Q&A responses for evaluation.

2. **Polymorphic Listing & Response Invariants**:
   - All 10 student interaction types (Events, Registrations, Applications, Polls, Q&A, Surveys, Announcements, Opportunities, Submissions, and Issues) must use the unified `ListingItem` and `ListingResponseRecord` schemas (`src/types/listings.ts`).
   - All store operations in `listingsStore.ts` must maintain the **Parallel Dual-Write Invariant** (`saveSiteContentToFirestore("listings", ...)` + `enqueueCloudWrite`), quota-safe compaction (`compactListingsDataset`), and cross-tab custom event dispatch (`src_listings_updated`).
   - Live polls must strictly enforce **1-vote-per-student integrity**, real-time percentage animation, and option-level vote tallies.
   - Grievance submissions must support encrypted/confidential routing and generate unique reference ticket IDs.

---

## 8. Practical Cross-Device Usability Invariant (Mobile & Laptop/PC)

1. **PC & Laptop Baseline Preservation Policy**:
   - The established desktop visual design, theme, color palette, navigation hierarchy, and layout structure are approved baselines. Do NOT overhaul or redesign the desktop experience.
   - However, resolve any functional bugs, alignment glitches, cut-offs, or keyboard interaction flaws discovered on PC/laptops.
   - **Desktop vs. Mobile Admin Console**: Desktop `/admin/*` pages remain strictly reserved for desktop PC/Mac workstations. `/admin/mobile/*` is the dedicated mobile operations console powered by `MobileAdminContext`; Mobile Admin Home (`/admin/mobile`) must use `getCountFromServer` + bounded `limit()` queries and **lazy-load** full collection listeners only when navigating to `/registrations`, `/payments`, `/events`, or `/inquiries`.

2. **Mobile Layout Adaptation Authority**:
   - Selective adaptations of mobile layout components (360px–420px) are authoritatively permitted and encouraged wherever desktop arrangements feel forced, cramped, or awkward on smartphones.
   - **Full-Width Touch Actions**: Convert cramped side-by-side action buttons into full-width stacked touch buttons (`flex flex-col-reverse sm:flex-row`).
   - **Mobile Sticky Action Bars**: Long content pages (such as event detail descriptions) should provide a sleek, sticky bottom action bar (`md:hidden fixed bottom-0`) with a clear call-to-action to eliminate user scrolling fatigue.
   - **Mobile-Adaptive Data Cards**: Multi-column data layouts and forms must stack vertically with zero horizontal clipping.

3. **Core Responsive & Accessibility Standards**:
   - **Zero Horizontal Overflow**: Every page, dialog, and modal must fit within `100vw` without unwanted horizontal scroll or layout bleed (`overflow-x: clip` / `overflow-x-clip` — never `overflow-x: hidden` on ancestors of `sticky` elements).
   - **44x44px Minimum Touch Targets**: All buttons, triggers, hamburger icons, close buttons, and tab selectors must provide a minimum touch target area of `44x44px` with adequate adjacent spacing (minimum 8px gap).
   - **16px Input Font Size Rule**: All form inputs, textareas, and `<select>` controls must maintain at least `16px` font size on screens `<= 767px` to prevent iOS Safari from automatically zooming the viewport upon focus.
   - **Viewport-Safe Modals & Navigation Drawers**: All modals must enforce `max-h-[90vh]` or `max-h-[92vh]` with smooth `overflow-y-auto` scrolling. Mobile navigation drawers must feature backdrop tap-to-dismiss and body scroll locking while open.

---

## 9. Individual Document Architecture Invariant (1 Event = 1 Document)

1. **Top-Level Document Isolation (Present & Future)**:
   - Every event created in the system lives as an independent document at path `/events/{eventId}` inside Firestore.
   - **Never consolidate or append events into a single monolithic document or array** as the primary data model.
   - Document IDs are derived deterministically using `getEventDocId(event)` (`id` || `slug`).
   - Benefits strictly enforced:
     - **Full Quota Headroom**: Each event has its own dedicated 1MB Firestore limit, ensuring detailed descriptions, multiple high-res posters, schedules, prizes, and custom registration questions never exhaust document size limits.
     - **Zero Cross-Event Contention**: Editing or saving Event A will never overwrite or conflict with concurrent edits to Event B.
     - **Sub-300ms Delta Saves**: Admin saves only trigger network writes for documents that were actually modified or added (`saveEventToFirestore`), completely bypassing unchanged events.
     - **Atomic Deletions**: Deleting an event deletes its dedicated document (`deleteEventFromFirestore`) without having to rewrite an entire catalog.

2. **Access Patterns**:
   - **Fetch All Events**: `getAllEventsFromFirestore()` queries `collection(db, "events")`.
   - **Single Event Lookup**: `getEventFromFirestore(idOrSlug)` directly inspects `doc(db, "events", docId)` or queries by slug.
   - **Real-Time Updates**: `subscribeToEventsFromFirestore(callback)` sets up an `onSnapshot` listener on `collection(db, "events")`.
   - **Server-Side Routes** (e.g. payment initiation, sitemap): Always query individual documents or the `events` collection via `getAllEventsFromFirestore()` or `getEventFromFirestore()`.

---

## 10. Firestore Read/Write Quota & Query Discipline (50K Reads / 20K Writes)

1. **Aggregation Counts (`getCountFromServer`)**:
   - Never use `getDocs` or `onSnapshot` over full collections just to compute `.length`, dashboard KPIs, or `maxRegistrations` caps.
   - Always use `getCountFromServer` (and server-cached routes like `/api/events/capacity` via `serverDb.ts`).

2. **Scoped Public Queries & Explicit `limit()`**:
   - Public routes (`/events/*`, `/verify`, `/hub`, `/dashboard`) must never call `getAllRegistrationsFromFirestore()` or `getAllUsersFromFirestore()`.
   - Always scope queries with `where(...)` + `limit(...)` or `getCountFromServer`, and include explicit `limit(...)` on all fallback/lookup queries.

3. **Stable Primitive `useEffect` Dependencies**:
   - Never pass full object references (such as `user`) into `useEffect` dependency arrays that attach Firestore listeners.
   - Always key on stable primitive fields (`user?.uid`, `user?.email`, `user?.btId`) to prevent multi-mount listener storms.

4. **No Tab-Switch Recovery Storms**:
   - `visibilitychange` handlers must never broadcast global listener-recovery events (`src_session_recovered`) on brief tab switches; restrict recovery to `online` events or extended backgrounding (`>= 5 min`).

5. **Deduplicate Batch & Ledger Writes**:
   - Deduplicate shared metadata writes (e.g., event club logos in certificate batches) once per unique entity, and avoid redundant intermediate status writes where a single atomic write suffices.

6. **Dev-Only Operation Instrumentation**:
   - Operation tracking (`devMetrics.ts` / `trackFirestoreOp`) must remain strictly gated to `NODE_ENV === "development"`, log zero PII, and never trigger additional Firebase operations.

7. **Server-Cached Public Catalog & SSR/Auth Memoization**:
   - Anonymous public catalog pages (`/`, `/events`, `/events/[slug]`, `/events/past`, `/clubs`, `/clubs/[slug]`, `/team`, `/archive`) must fetch from `/api/public/catalog` via `fetchPublicCatalog(scope)` instead of attaching live `onSnapshot` listeners.
   - Live event scopes (`events`, `home`) use `Cache-Control: no-store` + shared `unstable_cache` (`revalidate: 900`, tag `public-catalog-events`) and a 5s client burst TTL so updates appear instantly across all devices without extra Firestore reads; archive/static scopes (`past_events`, `clubs`, `team`, `gallery`, `founding`) keep `s-maxage=300, stale-while-revalidate=3600`.
   - All client mutations (`saveEventToFirestore`, `deleteEventPermanentlyFromFirestore`, `saveStoredEvents`, `saveSiteContentToFirestore` for catalog `docId`s) must call `invalidatePublicCatalogOnServer(...)` / `POST /api/public/catalog`, and all server-side event/tenure mutations (`PATCH /api/admin/events/basic`, `GET /api/events/capacity` auto-close, `POST /api/admin/tenure/switch`) must call `invalidatePublicCatalogTags(...)` directly.
   - SSR metadata helpers (`getHeroOgMetadata`, `getSEOLeadershipData`, `sitemap.ts`) must use a 5-minute server cache, and high-frequency session checks (`breakglass_owners`, `checkExistingStudentRegistration`) must use `sessionStorage` TTL memoization.

8. **Zero-Read Admin Mounts & Event-Scoped Admin Listeners**:
   - Desktop and mobile admin consoles (`/admin/registrations`, `/admin/payments`, `/admin/certificates`, `/admin/mobile/registrations`, `/admin/mobile/payments`) must never attach unbounded `subscribeToRegistrationsFromFirestore` or `subscribeToCertificates` on mount while no event is selected.
   - Always scope to the selected event (+ child sub-events when `isParentFest === true`) via `subscribeToEventRegistrationsFromFirestore` and `subscribeToEventCertificates`.
   - Do not include an `"All Events"` option on Registrations/Certificates or per-event count badges in event-picker dropdowns. On Payments, use `"All Pending Approvals"` via `subscribeToPendingRegistrationsFromFirestore` (`where("paymentStatus", "==", "PENDING")`).

9. **Blurred Gate & Pagination for `/admin/users` and Inspect-Scoped `/hub_responses`**:
   - `/admin/users` must never attach a full-collection `onSnapshot` on mount; gate behind an explicit **"Show Users"** action (**0 reads on mount**), paginate with `fetchUsersPageFromFirestore` (`limit(100)` + `startAfter`), and use `searchUsersInFirestore` for single-user lookups.
   - Engagement Studio (`/admin/listings`, `/admin/mobile/engagement`) must never attach unbounded `subscribeToListingResponses` on mount just for card counts; use `subscribeToSingleListingResponses(listingId, listingSlug)` only when an admin inspects a specific listing.

10. **Delta Sync Checkpoints, Soft-Delete Propagation & Single-Event Writes**:
    - Reserve IndexedDB Delta Sync (`deltaCache.ts`) for `registrations`, `certificates`, `hub_responses`, and `support_tickets`; keep `events` (`where("tenureId", "==", ...)` + `deleted_events_tombstones`) and `subscribeToPendingRegistrationsFromFirestore` on direct queries.
    - All Delta Sync listeners must gate attachment on `bucketReady = true` (after `getDeltaBucket()` resolves), enable `useDelta` only when `lastSyncedMillis !== null && Object.keys(cachedDocsMap).length > 0`, serialize `mergeDeltaDocs` per `bucketKey` (`withBucketLock`), ignore `fromCache` empty snapshots, and call `reconcileFullSeedBucket` after multi-query initial seeds.
    - Every client/API mutation (`setDoc`/`updateDoc`) on `registrations`, `certificates`, `hub_responses`, or `support_tickets` must stamp `deltaServerAt: serverTimestamp()`. Never hard-delete (`deleteDoc`/`batch.delete`) in delta-synced collections — soft-delete with `{ isDeleted: true, deltaServerAt: serverTimestamp(), purgeAt: +14d }`.
    - Admin event creates, edits, and toggles must use single-document `saveStoredEvent(evt)` rather than full-array `saveStoredEvents(eventsList)`, and `subscribeToTenureEvents` must only update `localStorage` (`src_events`) when `tenureId` matches the current active tenure.
