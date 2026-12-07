# Dog Breed Explorer — Implementation Plan

Source: `Assessment - Sr. React Native .docx` (Tripare AI).
Base: bare React Native 0.88.1 + TypeScript (already scaffolded in this repo).

---

## 0. What the real API looks like (checked 2026-12-07)

The doc's assumptions mostly hold, but a few things differ. These are the "messy source data" the assessment is testing for:

| Doc says | Reality | Plan |
|---|---|---|
| 48/page, 6 pages | Default is **30/page, 10 pages**; `page[size]=48` gives **6 pages** | Always send `page[size]=48`; read `meta.pagination.last` and `records` instead of hard-coding 6 / 283 |
| Coat length: short/medium/long/wire | `coat.length` ∈ short/medium/long/**hairless**; "wire" lives in `coat.type` | Derive a `coatFilter` key: `wire` if `coat.type === 'wire'`, else `coat.length` |
| Up to 9 images | **1–10** images per breed | Don't assume a count; gallery handles 1..n |
| All fields present | 1 breed has **no `coat`**, 1 has **no `traits`** | Validate every record with type guards; nullable fields render "Unknown" |
| Group on breed | Group is in `relationships.group.data.id` | Join to `/groups` (9 groups); breeds with an unknown group go to "Other" |
| Hypoallergenic yes/no | Only 13/283 are `true` | Fine, but the filter will be very narrow |

Weights are integers in kg (3–113), traits are ints 1–5 (except `exercise_minutes`).

---

## 1. Technical decisions (feeds DECISIONS.md)

| Area | Choice | Why |
|---|---|---|
| State | **Redux Toolkit** + `createEntityAdapter` | Matches the existing `src/redux` folder; entity adapter gives the required *normalized* cache for breeds/groups; `createSelector` memoizes filter results |
| Persistence | **SQLite** (`@op-engineering/op-sqlite`) | 283 heavy rows + image-cache index; SQL lets us query/update one breed without rewriting a whole blob (AsyncStorage would) |
| API layer | Custom `apiService` (fetch + type guards) + sync service | We need full control over "fetch 6 pages → merge → transactionally write", partial failure, and backoff. RTK Query/React Query are built for per-screen caching, not a dataset-level offline sync |
| Retry | Exponential backoff with jitter (e.g. 0.5s, 1s, 2s, 4s, max 4 tries), per page | One bad page shouldn't throw away the other five |
| Network | `@react-native-community/netinfo` + `AppState` | Sync again when the network comes back or the app comes to the foreground |
| List | **`@shopify/flash-list`** with sticky group headers | Recycles views, so heavy rows stay at 60fps; better than `SectionList` for 283 rich rows |
| Images | `@d11/react-native-fast-image` for display + our own **LRU disk cache** (`react-native-blob-util`) indexed in SQLite | The doc asks for cache *size limits*; owning the index lets us enforce a byte cap and evict least-recently-used images |
| Navigation | React Navigation: native-stack + material-top-tabs (`react-native-pager-view`) | Type-safe with `RootStackParamList`; native tabs for Overview / Traits / Gallery |
| Errors | `react-error-boundary` around List, Details, and each Details tab | One broken tab doesn't take down the screen |
| Env | `react-native-config` | Reads `.env` (`API_BASE_URL`, cache limits, stale threshold) |
| Theme | `useColorScheme` + a theme object in `src/theme` | Light + dark screenshots are required |

**Image strategy**
- List: `thumb` of the first image only. After the first sync, prefetch all 283 thumbs in the background (≈ small, fits in the cap).
- Details / Gallery: `medium` on open; `large` only when the user opens fullscreen/zooms ("upgrade on demand").
- Cap: e.g. `IMAGE_CACHE_MAX_MB=100`. Thumbs are pinned (never evicted); medium/large are evicted LRU.

**Perf trade-off to call out in DECISIONS.md:** rows are heavy (nested traits, coat, origin, 1–10 images × 4 URLs). The list must not carry that. We keep a **lean `BreedListItem`** (id, name, groupId, thumb, sizeBand, coatFilter, hypoallergenic, 3 trait scores, search key) for the list and filters, and load the full breed only on the Details screen.

---

## 2. Data model

### SQLite schema (feeds ARCHITECTURE.md)
```sql
breeds(id TEXT PK, name TEXT, group_id TEXT, size_band TEXT, coat_filter TEXT,
       hypoallergenic INT, good_with_children INT, good_with_dogs INT,
       good_with_strangers INT, thumb_url TEXT, search_key TEXT,
       payload TEXT,           -- full validated JSON for details
       updated_at INTEGER)
groups(id TEXT PK, name TEXT)
sync_meta(key TEXT PK, value TEXT)   -- last_synced_at, last_error, schema_version
image_cache(url TEXT PK, path TEXT, bytes INT, variant TEXT, pinned INT, last_access INTEGER)
```
Indexes on `group_id`, `size_band`, `coat_filter`. Breeds and groups are written in one transaction, so the cache is never half-updated.

### Derived fields (computed once, at sync time)
- `sizeBand` from the average weight midpoint of male and female: small < 10 kg, medium 10–25, large 25–45, giant > 45. Thresholds go in `src/config`.
- `coatFilter`: see section 0.
- `searchKey`: lowercase `name + other_names`, joined.

---

## 3. Sync flow

```
App start
  → hydrate Redux from SQLite (fast, <3s target)  → UI shows cached data
  → if online and stale (> SYNC_STALE_MINUTES)  → sync()
sync():
  groups  = GET /groups                            (retry w/ backoff)
  page1   = GET /breeds?page[size]=48&page[number]=1  → read last, records
  pages2..last in parallel (limit 3)               (each with its own retry)
  validate each record (type guards, drop + log invalid)
  if all pages OK → transaction: upsert breeds+groups, delete breeds not seen, set last_synced_at
  if some pages failed → upsert what we got, keep old rows, set last_error → error banner
Triggers: NetInfo offline→online, AppState → active, pull-to-refresh
Details screen: GET /breeds/:id in background to refresh that one breed
```
UI states: `Last synced 2 hours ago` · `Offline – showing cached data` · `Some data couldn't be updated (Retry)` · first launch with no cache and no network → empty state with Retry.

---

## 4. Folder mapping (existing `src/` structure)

| Folder | Contents |
|---|---|
| `apiService/` | `client.ts` (fetch, timeout, backoff), `dogApi.ts` (breeds, breed, groups), `guards.ts` (type guards, no `any`) |
| `models/` | `Breed`, `BreedListItem`, `Group`, `Image`, raw API DTO types |
| `services/` | `syncService.ts`, `imageCache.ts` (LRU), `db.ts` (SQLite open/migrations/queries) |
| `redux/` | `store.ts`, `breedsSlice` (entity adapter), `groupsSlice`, `filtersSlice`, `syncSlice`, `selectors.ts` |
| `hooks/` | `useDebounce`, `useNetworkStatus`, `useFilteredBreeds`, `useSync`, `useCachedImage` |
| `helper/` | `deriveSizeBand`, `deriveCoatFilter`, `buildSearchKey`, `formatRelativeTime` |
| `utils/` | `backoff.ts`, `logger.ts`, `bytes.ts` |
| `navigation/` | `RootNavigator`, `DetailsTabs`, `types.ts` (param lists) |
| `screens/` | `BreedListScreen`, `BreedDetails/{Overview,Traits,Gallery}Tab` |
| `components/` | `BreedRow`, `GroupHeader`, `SearchBar`, `FilterSheet`, `Chip`, `TraitScale`, `SyncBanner`, `ErrorFallback`, `CachedImage`, `Attribution` |
| `theme/` | colors (light/dark), spacing, typography, `ThemeProvider` |
| `config/` | env reading, constants (page size, thresholds, cache MB) |
| `types/` | `react-native-config.d.ts`, navigation global types |
| `assets/` | placeholder image, app icon |
| `artifacts/` | profiler / memory screenshots for PERFORMANCE.md |
| `__tests__/` | unit + component tests |

---

## 5. Build phases

**Phase 1 — Foundation (~0.5 day)**
- Turn on strict TS (`strict`, `noUncheckedIndexedAccess`) and add ESLint `@typescript-eslint/no-explicit-any: error`
- Install dependencies, `react-native-config`, theme with light/dark, navigation shell with typed params
- `npm run android` still works

**Phase 2 — Data layer (~1 day) — critical**
- API client with timeout + backoff, type guards for every DTO
- SQLite schema + migrations; sync service (parallel pages, partial failure, transaction)
- Redux slices + hydrate from DB; NetInfo/AppState triggers
- Unit tests: guards with messy fixtures, backoff, merge/partial-failure, derive helpers

**Phase 3 — Breed List (~1 day)**
- FlashList with sticky group headers, memoized `BreedRow`, fixed row height
- Debounced search (250 ms); filter sheet: group, size, coat, hypoallergenic, trait thresholds (1–5 stepper for children/dogs/strangers)
- Active-filter chips + "N results"; pull-to-refresh; `SyncBanner`

**Phase 4 — Details (~1 day)**
- Overview: description, life span, male/female weight & height, origin, other names, kennel clubs
- Traits: 10 scores as 1–5 bar scales, exercise minutes as its own bar/label, temperament chips
- Gallery: swipeable pager, medium → large on demand, attribution (author, license, source link) under each image
- Refresh single breed via `/breeds/:id`

**Phase 5 — Images + perf (~0.5 day)**
- LRU disk cache with byte cap, pinned thumbs, background thumb prefetch
- Measure: Flashlight/Perf Monitor FPS, Android Studio memory profiler while scrolling, `react-native-bundle-visualizer` for bundle size; save screenshots to `src/artifacts`

**Phase 6 — Quality + docs (~1 day)**
- Error boundaries, accessibility labels/roles (screen reader), offline/empty states
- Tests: components (list filtering, banner), `npm test` green
- Docs: README (Quick Start, architecture + mermaid, decisions, perf report, 4–6 screenshots), ARCHITECTURE.md, DECISIONS.md, PERFORMANCE.md
- Bonus: Maestro E2E (search → open details → gallery), GitHub Actions running lint + typecheck + tests

Total: ~5 working days.

---

## 6. Questions to send Tripare before starting

1. The API returns 30/page by default (10 pages). Is using `page[size]=48` to get 6 pages what you intended?
2. "Wire" is a coat *type*, not a length, and some breeds are "hairless". OK to expose filter values short / medium / long / wire / hairless?
3. Is a size band derived from weight alone (with documented thresholds) acceptable?
4. iOS: is Android-only verification acceptable for the demo, or must both platforms run?
5. Repo name: should it be exactly `tripare-dog-breeds`?

## 7. Risks
- RN 0.88 is very new: check every native library (op-sqlite, flash-list, fast-image, pager-view) builds before relying on it; fall back to `react-native-quick-sqlite` / `expo-image` if one doesn't.
- `dogapi.dog` rate limits are undocumented: limit to 3 parallel requests and back off on 429.
- 283 × up to 10 images × 3 variants is far too much to cache, so only thumbs are cached eagerly.
