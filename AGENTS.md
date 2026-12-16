# AI Agent Operational Directives — SRC JDCOEM Web Platform

This repository enforces strict production engineering standards. Every agent working in this codebase must adhere to the following directives without exception.

For detailed standards and implementation examples, refer to [DEVELOPMENT_RULES.md](file:///Users/harshxfr/SRC%20web/DEVELOPMENT_RULES.md).

---

## Non-Negotiable Directives

1. **Every Feature Must Actually Work**:
   - Never implement mockup or half-baked UI buttons. If a button, modal, or input exists, its entire data flow (validation, persistence, event dispatch, Firestore sync, and refresh endurance) must be fully implemented and verified.

2. **The 5MB LocalStorage Invariant**:
   - Never write raw base64 photos or uncompacted camera files directly into `localStorage`.
   - Always run dataset auto-compaction (`compactCouncilDataset`, `compactPillarsDataset`, `compactClubDataset`) before writing.
   - Always wrap `localStorage.setItem` in try/catch.

3. **Instant Cloud Synchronization Invariant**:
   - Every single store write, edit, addition, reorder, or deletion must immediately trigger direct cloud synchronization to Firestore (`saveSiteContentToFirestore(collection, data)`).
   - Never defer or lazy-sync cloud writes. Local state and cloud state must be updated in parallel.
   - Combine direct instant Firestore writes with atomic queue backup (`enqueueCloudWrite`) so connectivity dips never drop data.
   - Ensure Firestore real-time subscribers immediately broadcast cloud changes across all browser tabs via custom events.

4. **No Silent Data Stripping**:
   - Never wipe or overwrite user-saved data with empty strings or stock placeholders.
   - `MAX_SAFE_BASE64_LENGTH` in `dataSyncEngine.ts` is 350,000 bytes.
   - Always preserve all optional fields (`email`, `linkedin`, `quote`, `bio`, `order`) during object mapping.

5. **Zero-Latency Optimistic State Updates for Images**:
   - In `ImageUploadDropzone`, generate an optimized high-density WebP data URL in `< 50ms` and call `onUrlChange` immediately.
   - Do not make the form wait on Firebase Cloud Storage network requests before saving. Cloud upload runs in the background.
   - Always include `unoptimized={true}` on Next.js `<Image />` when rendering dynamic or base64 assets.

6. **Draft Isolation Invariant**:
   - Public pages (`/team`, `/about`, `/events`, `/archive`) must never display items with `isLive === false` or `status === "draft"`.
   - Draft states are strictly reserved for `/admin/*` views.

7. **Quality & Verification Gate**:
   - Before completing any task, run `npm run build`. The build must succeed with code 0 and 0 errors.
   - Test data persistence across full page refreshes.
   - Commit all changes with clean Conventional Commits.

8. **Dynamic Hierarchy & Polymorphic Engagement Invariant**:
   - Never hardcode festival, event, or competition names in codebase logic.
   - Any event can be an umbrella festival (`isParentFest: true`), and any sub-competition dynamically references its parent via `parentEventId`.
   - All engagement primitives (Events, Applications, Polls, Opportunities, Submissions, Grievances) must follow the polymorphic `ListingItem` data architecture with instant Firestore dual-write, 5MB quota compaction, and real-time cross-tab reflection.

9. **Cloud-Authoritative Dataset Invariant (Zero Deletion Resurrection)**:
   - For all entity datasets (council members, clubs, events, tenures, listings, users), **remote Firestore state is strictly authoritative for the presence or deletion of items**.
   - Client sync engines (`reconcileArrayDatasets`, `mergeRemoteUsers`, stores) must **NEVER** re-append or resurrect "local-only" items found in `localStorage` into the synced cloud array.
   - Items deleted by administrators in Firestore must stay deleted across all client devices without requiring manual cache clearing.

10. **Zero Passive Cloud Write-Backs (No Mount/Auth Overwrites)**:
    - Page mounts, component render cycles, and auth state listeners (`subscribeToAuth`, `useEffect`) must **NEVER** initiate autonomous write-backs to Firestore.
    - Cloud writes (`saveSiteContentToFirestore`, `saveUserProfileToFirestore`, `saveRegisteredUser`) are strictly permitted **ONLY** in response to explicit, intentional user interactions (submitting a form, saving a profile edit, admin roster saves).
    - Resolving local badges or roles on client devices must never push computed client-side state back to the database. Firestore user profiles are authoritative.

11. **Real-Time Single-Listener Subscription on Admin & Hub Surfaces (Scoped for Large Collections)**:
    - Every admin console (`/admin/listings`, `/admin/registrations`, `/admin/events`, `/admin/team`, etc.) and student tracking surface (`/dashboard`, `/hub`) must:
      1. Hydrate synchronously from `localStorage` (`getStored*()`) for 0ms initial render (except `/admin/users` which gates cloud reads behind `"Show Users"`).
      2. Attach a single multiplexed or **scoped** real-time listener (`subscribeTo*()`), avoiding duplicate cold-load reads. For large growing collections (`registrations`, `certificates`, `hub_responses`, `users`), **scoped/on-demand** listeners (`subscribeToEventRegistrationsFromFirestore`, `subscribeToEventCertificates`, `subscribeToPendingRegistrationsFromFirestore`, `subscribeToSingleListingResponses`) or paginated `getDocs` take precedence over full-collection listeners on mount.
    - **Never** call `sync*FromFirestore()` or `getAll*FromFirestore()` on mount when `subscribeTo*()` is already attached on the same surface (prevents 2× cold-load reads).
    - Standalone `sync*FromFirestore()` calls must enforce the 60s session freshness guard (`isSessionSyncFresh` / `markSessionSynced` in `dataSyncEngine.ts`).
    - Submissions, votes, or modifications made on any device must reflect across all active admin and student screens with zero latency without requiring a page refresh.

12. **Dual-Device Usability Invariant (Mobile & Laptop/PC)**:
    - Every feature, dialog, flow, and page must operate reliably and efficiently on both mobile smartphones (360px–420px) and laptop/PC screens (1024px–1920px).
    - **Preserve Desktop Baseline**: Treat the approved desktop visual design, theme, and layout structure as authoritative. Do not redesign desktop surfaces unless resolving explicit functional bugs, alignment glitches, or container overflow issues.
    - **Permitted Mobile Adaptations**: Always adapt cramped mobile elements into full-width stacked touch buttons, responsive single-column layouts, and mobile sticky action bars to ensure friction-free usability on public student/visitor pages.
    - **Desktop vs. Mobile Admin Console**: Desktop `/admin/*` pages remain strictly for desktop workstations, while `/admin/mobile/*` is the dedicated mobile operations console powered by `MobileAdminContext`. Mobile Admin Home (`/admin/mobile`) must use `getCountFromServer` + bounded `limit()` queries, and Mobile `/registrations` & `/payments` must use event-scoped / pending-only listeners (`setScopedEventSlug`) rather than streaming full collections on mount.
    - **No Double Navbar Offset**: Since `<main>` in `src/app/layout.tsx` already applies `pt-16` for the fixed navbar, top-level page containers and hero banners must use `pt-6 sm:pt-12` (or `pt-8 sm:pt-12` for full-bleed banners) and never `pt-20`/`pt-24`.
    - **Viewport-Safe Heroes & Modals**: Use `100dvh` (`h-[calc(100dvh-4rem)]` with mobile `min-h-[540px]`, or `h-auto min-h-[420px]`) so hero headlines, metadata, and primary CTAs fit above the fold without clipping on 375×667+ viewports.
    - **Dedicated Mobile Patterns**:
      - *Multi-Step Flows (`>3` steps)*: Render a compact mobile progress header + segmented bar (`sm:hidden`) instead of squeezing `4–5` columns into `<640px`.
      - *Carousels & Filter Toolbars*: Use native `snap-x snap-mandatory` touch scrolling on `<768px` (reserve `animate-marquee-glide` for `md:` and above). Use single-row `overflow-x-auto no-scrollbar` pill bars with a right-edge fade gradient on mobile instead of multi-row `flex-wrap` stacks.
      - *Mobile Density & Balanced Grids*: Scale section/card spacing (`py-6 sm:py-12`, `space-y-10 sm:space-y-16`, `p-5 sm:p-8`) to avoid excessive mobile scrolling, and span trailing cards in odd-count grids (`col-span-2 sm:col-span-2 lg:col-span-1`) so no orphan card sits alone.
    - **Standards**: Zero horizontal overflow using `overflow-x: clip` (`overflow-x-clip`) — never `overflow-x: hidden` on ancestors of `sticky` elements — minimum 44x44px touch targets on buttons/triggers, viewport-safe scrollable modals, and 16px minimum font size on mobile inputs to prevent iOS Safari auto-zooming.

13. **1 Event = 1 Document Invariant (Strict Document Isolation in Present & Future)**:
    - In Firestore, every event must strictly and permanently reside as an independent, individual document inside the top-level `/events/{eventId}` collection.
    - **Never consolidate or aggregate events into a single array document** as the primary datastore.
    - Each event document maintains its own dedicated 1MB quota headroom, independent CRUD operations, sub-second delta writes, and zero cross-event write collisions.
    - All queries, subscriptions (`subscribeToEventsFromFirestore`), single-item lookups (`getEventFromFirestore`), collection fetches (`getAllEventsFromFirestore`), and mutations (`saveEventToFirestore`, `deleteEventFromFirestore`) must target individual documents in `/events/{eventId}`.

14. **Firestore Read/Write Quota & Query Discipline (50K Reads / 20K Writes Daily Guardrail)**:
    - **Use `getCountFromServer` for Counts & Capacity**: Never use `getDocs` or `onSnapshot` over full collections just to compute `.length`, dashboard KPIs, or `maxRegistrations` caps. Always use `getCountFromServer` (and server-cached routes like `/api/events/capacity`).
    - **No Unbounded Public Collection Scans**: Public routes (`/events/*`, `/verify`, `/hub`, `/dashboard`) must never call `getAllRegistrationsFromFirestore()` or `getAllUsersFromFirestore()`. Always scope queries with `where(...)` + `limit(...)` or `getCountFromServer`.
    - **Primitive `useEffect` Dependencies for Listeners**: Never pass full object references (such as `user`) into `useEffect` dependency arrays that attach Firestore listeners; always key on stable primitive fields (`user?.uid`, `user?.email`, `user?.btId`) to prevent multi-mount listener storms.
    - **No Tab-Switch Recovery Storms**: `visibilitychange` handlers must never broadcast global listener-recovery events (`src_session_recovered`) on brief tab switches; restrict recovery to `online` events or extended backgrounding (`>= 5 min`).
    - **Deduplicate Batch & Ledger Writes**: Deduplicate shared metadata writes (e.g., event logos in certificate batches) once per unique entity, and avoid redundant intermediate status writes where a single atomic write suffices.
    - **Server-Cached Public Catalog (Zero Public `onSnapshot`)**: Anonymous public catalog routes (`/`, `/events`, `/events/[slug]`, `/events/past`, `/clubs`, `/clubs/[slug]`, `/team`, `/archive`, and footer/home sections) must **never** attach live Firestore `onSnapshot` listeners; always fetch via `fetchPublicCatalog(scope)` (`/api/public/catalog` backed by shared Next.js `unstable_cache`: `events`/`home` use `Cache-Control: no-store` + `revalidate: 900` tagged `public-catalog-events` for instant updates; `past_events`, `clubs`, `team`, `gallery`, `founding` use `s-maxage=300, stale-while-revalidate=3600`). Client mutations (`invalidatePublicCatalogOnServer`) and server-side mutations (`invalidatePublicCatalogTags` in Mobile Admin `PATCH /api/admin/events/basic`, Capacity auto-close, and Tenure Switch) must immediately invalidate the cache. Reserve live `subscribeTo*()` listeners for `/admin/*`, `/dashboard`, and `/hub`.
    - **Zero-Read Admin Mounts & Event-Scoped Consoles**: Desktop and mobile admin consoles (`/admin/registrations`, `/admin/payments`, `/admin/certificates`, `/admin/mobile/registrations`, `/admin/mobile/payments`) must **never** attach unbounded `subscribeToRegistrationsFromFirestore` or `subscribeToCertificates` on mount while no event is selected (`selectedEventSlug === ""`). Scope listeners to the selected event (+ child sub-events when `isParentFest === true`) via `subscribeToEventRegistrationsFromFirestore` and `subscribeToEventCertificates`. Never offer an `"All Events"` option on Registrations/Certificates or per-event count badges in event-picker dropdowns; on Payments, use `"All Pending Approvals"` (`subscribeToPendingRegistrationsFromFirestore`, `where("paymentStatus", "==", "PENDING")`).
    - **Blurred Gate & Pagination on `/admin/users`**: Never attach `subscribeToUsersFromFirestore` (`onSnapshot` over all users) or load all users on mount. Gate `/admin/users` behind an explicit **"Show Users"** action (**0 reads on mount**), paginate with `fetchUsersPageFromFirestore` (`limit(100)` + `startAfter`), and use `searchUsersInFirestore` for single-user lookups.
    - **Inspect-Scoped Engagement Responses**: Never attach unbounded `subscribeToListingResponses` (`/hub_responses`) on mount in `/admin/listings` or `/admin/mobile/engagement` just for card counts; use `subscribeToSingleListingResponses(listingId, listingSlug)` only when an admin opens/inspects a specific listing.
    - **Delta Sync & Soft-Delete Propagation (`deltaCache.ts`)**:
      - IndexedDB Delta Sync (`where("deltaServerAt", ">", cursor - 5s)`) is reserved for large/growing collections (`registrations`, `certificates`, `hub_responses`, `support_tickets`). Keep small collections (`events` via `where("tenureId", "==", ...)` + `deleted_events_tombstones`) and small live queues (`subscribeToPendingRegistrationsFromFirestore`) on direct queries.
      - Every Delta Sync listener must: (1) await `getDeltaBucket()` (`bucketReady = true`) before attaching Firestore listeners (never let `onAuthStateChanged` attach a full query before IndexedDB loads), (2) enable `useDelta` only when `lastSyncedMillis !== null && Object.keys(cachedDocsMap).length > 0`, and (3) serialize `mergeDeltaDocs` per `bucketKey` via `withBucketLock`, ignore `fromCache` empty snapshots, and call `reconcileFullSeedBucket` after multi-query initial seeds.
      - **Mandatory `deltaServerAt` & Soft-Delete (`isDeleted: true` + `purgeAt`)**: Every client/server write to a delta-synced collection must stamp `deltaServerAt: serverTimestamp()`. Never hard-delete (`deleteDoc` / `batch.delete`) in delta-synced collections — soft-delete with `{ isDeleted: true, deltaServerAt: serverTimestamp(), purgeAt: +14d }` so all clients prune deleted records and Firestore TTL cleans them up.
    - **Single-Document Event Writes & Active-Tenure `localStorage` Guard**: Admin event creates, edits, and toggles must use `saveStoredEvent(evt)` instead of full-array `saveStoredEvents(eventsList)` diffing, and `subscribeToTenureEvents` must only persist `src_events` (`localStorage`) when `tenureId` matches the current active tenure.
