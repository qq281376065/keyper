# Keyper

English | [简体中文](README.md)

**Official site 1 / Download: <https://keyper-av7duw3mf53.qoder.zone/><br>Official site 2 / Download: <https://keyper.tonedhornbill16.chatgpt.site>**

A cross-platform key-value cache manager built with **TypeScript + Electron + React 19 + electron-builder**.

**Redis and Memcached, side by side.** Each is wired in as an isolated engine module —
configuration, connection pools, logs and search history are stored per engine, so a fault in one
module cannot reach the other. Adding a new engine only means implementing an adapter and
registering it; no existing code path has to change.

| Engine | Capabilities |
| --- | --- |
| **Redis** | Multiple databases, six data structures (string / hash / list / set / zset / stream), full-database content search, Pub/Sub, slow log, key memory analysis, monitoring charts, keyspace notifications, multi-hop SSH tunnels, built-in CLI, Stream administration, Lua script runner |
| **Memcached** | Stats and hit rate, full key browsing (`lru_crawler metadump`, falling back to `stats cachedump` on older servers), paged loading, single-key view and CRUD, batch delete / TTL / prefix rename, monitoring charts, `flush_all`, runtime settings |

> This project began as a React port of RedisDesktop (Vue 3). The main process, preload, IPC,
> shared type contracts and packaging configuration follow that structure; the renderer has been
> rebuilt around a multi-engine architecture.

Current version: `1.3.2`

What changed in this release (1.3.1 → 1.3.2):

- **Streamlined string value toolbar** — The main toolbar for Redis and Memcached string values now shows only Format / JSON beautify / Word wrap / Refresh / More. Edit, Copy, Original text reader and Export move into the More dropdown, reducing crowding on narrow panels and keeping the search box on the same row. Edit is disabled with its hint in decoded views, and the Redis copy / export scope menu keeps a back button to the More menu. The "More" label and disabled menu-item styling cover all six languages.
- **Full regression** — typecheck, 69 unit test files (68 passed, 1 fully skipped; 654 tests passed, 61 skipped because they require a local Redis), 4,076 i18n keys across six languages, 15 style-convention assertions, 35 e2e smoke assertions, production build and CSP check all pass.

Previous release (1.3.0 → 1.3.1):

- **Safe writes and draft protection** — Editing string / hash / list / set / zset values now uses server-side atomic guarded writes: before saving it checks key type, original value, target field / member and position, blocking overwrites on duplicate fields or members, type changes, missing permissions and missing CAS versions. Value edits preserve the original key TTL and Hash field TTL. Conflicts show three unchanged texts — original, current value and my edit — with a choice to overwrite or keep the draft. Unsaved drafts are isolated by connection / database / key and restored after reconnect, and conflict-prone delete, rename, connection removal or quit actions warn and block. Hash add / rename, ZSet add / score edit and List insert / delete also validate duplicates and positions.
- **Reconnect recovery and weak-network stability** — Reconnecting restores the previous database, filters and open key tabs while keeping keys selected during the outage, and stale responses from old requests, database switches or closed tabs can no longer write back into the current view. Closing / reconnecting releases old connections, listeners and timers to avoid resource leaks. Fixes duplicate command execution on weak networks; Memcached timeouts are no longer retried and retain known, unknown and explicit failure outcomes; unexecuted bulk tasks cannot follow a database switch and progress notifications are coalesced per connection.
- **Large-value and large-dataset performance** — JSON parsing, formatting and tree building run in a Worker while preserving large integers, duplicate fields and escaped text; oversized trees are not transferred, and cancellation / timeout terminates the Worker and clears timers. Long text loads by page without losing characters, splitting line breaks or truncating emoji. The value area adds an "Original text reader" dialog with paging, wrapping, large font and full-text copy, and cells can expand in place. Value caching keeps only the latest 5 background snapshots, drafts and current value, evicting over budget first. Million-key databases are paged on demand without background scanning to cursor zero when opened.
- **Resumable Windows updates and motion settings** — Windows full-package updates support HTTP Range resumption: with a trusted digest and total size the download resumes from the existing offset, validates response range and total length, verifies the complete SHA-512 after resuming, and falls back to a clean restart once on failure while the panel reports resumed progress. Global settings add "Reduce motion" (follow system / on); polling refreshes pause while the window or tab is hidden.
- **UI polish and all-skin adaptation** — Refreshed instance overview header and metric cards; tab environment / read-only badges stay high-contrast across all skins, and the connected indicator gains a breathing animation; icon classes inherit button text color to fix faint icons on light skins; slow-log header actions are larger and anchored right, wrapping only when narrow; fixed flush corner joins on string output and status bar, hash / list / set / zset / stream footers, and the JSON viewer panel and tab strip; refined connection sidebar bulk-action bar; timestamp converter time input supports copy and paste.
- **Full regression** — typecheck, 69 unit test files (68 passed, 1 fully skipped; 654 tests passed, 61 skipped because they require a local Redis), 4,075 i18n keys across six languages, 15 style-convention assertions, 35 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.15 → 1.3.0):

- **In-app update center overhaul** — The home badge, bottom-bar status and popover share one update session: auto-check runs about 3 seconds after launch, re-checks every 24 hours after success and backs off from 15 minutes on failure; a discovered update only lights the home badge and bottom-bar entry, and can be skipped per version or snoozed for 30 minutes, 2 hours or 9 a.m. the next day. Downloads continue in the background when the popover is hidden, and clicking the progress status at the right of the CLI bar restores the panel; when a download completes it defaults to manual confirmation, and only explicitly choosing "install on exit" schedules installation in the exit confirmation with active connections listed; timed reminders never trigger a restart. Before installing it checks unsaved value edits, bulk tasks and CLI commands, blocks installation while work is active, and verifies the actual version after restart with an update receipt. Adds feed protocol validation, checked-target binding, download target-change protection and distinct failure states.
- **Confirmation dialog 2.0 and confirmation queue** — Scene-specific illustrations (delete key / delete field / favorites / high-risk command / exit / export), target connection, environment and database labels; details support copy, expand, JSON formatting, localized timestamps and human-readable TTL; destructive actions support phrase verification with per-character progress and errors, and buttons lock while executing; multiple confirmations queue in order, actions execute inside the dialog and signal the activity log on success; CLI high-risk commands and quitting use the new dialog.
- **Instant activity log feedback and auto refresh** — A lightweight activity event bus shows a ~5-second "Activity log" toast after a confirmed action succeeds; clicking it opens the right log drawer with connection / engine filters prefilled. While open, the drawer refreshes with a debounce as new activity arrives.
- **Key browser "vermilion porcelain" refresh** — Redis and Memcached key browsers share `src/styles/key-browser.css`: reworked toolbar, search/filter, view switch, tree rows, favorites and batch selection; the database picker uses Radix DropdownMenu; tree / flat virtual lists use a unified `--key-row` (25px compact / 31px default) to avoid scroll drift; updated folder and check icons, adapted to all skins and global font sizes.
- **Value-area / server overview redesign** — Redis Server Overview and Memcached Overview share a new header, three metric cards (server, memory history chart, hit-rate ring) and searchable grouped fields; existing metrics samples feed the memory chart without extra polling; fixes connection-switch / refresh races and the false 0% hit rate with no requests; responsive to the value-area width.
- **Full regression** — typecheck, 64 unit test files (63 passed, 1 fully skipped; 594 tests passed, 50 skipped because they require a local Redis), 4,050 i18n keys across six languages, 15 style-convention assertions, 34 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.14 → 1.2.15):

- **Operation log becomes an event timeline** — The right-side log drawer is rebuilt as a timeline of cards with date, connection and engine pickers plus keyword search across time, action, detail, result, engine, connection and success/failure; it adds quick filters for All / Changes / Deletes / Failed and per-field sorting, incremental rendering, expandable operation details with duration, and one-click detail copy. A shared `shared/log-query.ts` matcher now backs the main process, mock and timeline, with a unified 5,000-row filtered limit. Log severity is classified from the operation type and parsed CLI command head, so keys like `GET cache:flushdb` are no longer mistaken for a database flush.
- **Drag to reorder tabs** — Home stays fixed first while tool and connection tabs can be dragged into any mixed order in the tab bar, with a drag threshold, edge auto-scroll and Esc cancel. The overflow menu and context actions such as close-to-the-right, close-others and close-all now follow the dragged visual order.
- **Refreshed toolbox panel** — The panel widens to 414px, shrinks with the window and caps its height; it adds a toolbox illustration and tool count. `/` focuses search, arrow keys move between cards, Enter opens the focused card, PageUp/PageDown change pages, and Esc unwinds step by step from the More categories menu to sort mode, search text and finally the panel. Search now also matches tool ids and keywords, and hover plus keyboard reordering are steadier in sort mode.
- **Theming and full regression** — Log drawer styles move into `src/styles/log-panel.css` and adapt to every skin, and consistent home layout across all 18 skins is now covered by e2e. typecheck, 60 unit test files (59 passed, 1 fully skipped; 541 tests passed, 50 skipped because they require a local Redis), 3,942 i18n keys across six languages, 15 style-convention assertions, 34 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.13 → 1.2.14):

- **Value table and long-text scrolling fixes** — Virtual-row height remeasurement now compensates only for rows fully above the viewport, fixing clipped or overlapping long values on the first screen; reaching the end pins against the last row, filter changes return to the first result and reset positioning, and loading more keeps the current reading position; empty Hash field names are now measured correctly. String and Memcached line views share `VirtualRows`: wrapped long text scrolls to the last line in one pass, nowrap mode scrolls horizontally with line numbers pinned left, narrow column headers tighten sort affordances, the index column reserves width from the total digit count, and the top-three ZSet rank digits are centered horizontally and vertically. Wrap toggles now expose `aria-pressed`.
- **Refreshed default Vermilion home page** — The default light/dark home page now uses the terminal-cat illustration (`vermilion-terminal-cat.svg`, replacing `vermilion-stack.svg`); the hero, bottom-aligned primary and secondary actions, feature-card headings and icon tiles, shortcuts table, compatibility list and responsive rules for narrow/short windows are refined, while other art skins keep their own home illustrations and styling.
- **Full regression** — typecheck, 58 unit test files (57 passed, 1 fully skipped; 531 tests passed, 50 skipped because they require a local Redis), 3,931 i18n keys across six languages, 15 style-convention assertions, 33 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.12 → 1.2.13):

- **UI 2.0 "Vermilion" theme and shared controls** — A new `src/styles/vermilion.css` stylesheet loaded after the existing styles gives the default light/dark themes a vermilion paper palette while all other skins derive their colours from existing semantic tokens. Control radii, the default 30px control height (which scales with the global font size), focus rings and primary/secondary action hierarchy are unified; the default database selector uses a customizable `base-select` popup list, and value-toolbar actions become separate pill buttons whose secondary labels collapse on narrow panes while keeping accessible names and tooltips.
- **Redis and Memcached value-area polish** — Default single-line row height is now 38px, with the virtual list estimate updated to match. ZSet rows gain member pixel marks, score bars scaled against the full set's maximum and global descending-rank badges that do not renumber after sorting or filtering (bars hide for partial loads, negative scores, timestamps, invalid values and equal scores). Column resizing now constrains from measured widths and available space, and Hash editing no longer passes ZSet objects into its string comparator under the shared sort state, fixing a white-screen crash.
- **Feedback and docs** — Global toasts now carry success/warning icons and an accessible `role`; UI 2.0 component audit and interactive preview are added as `docs/ui-2.0-audit.md` and `docs/ui-2.0-preview.html`.
- **Full regression** — typecheck, 58 unit test files (57 passed, 1 fully skipped; 531 tests passed, 50 skipped because they require a local Redis), 3,931 i18n keys across six languages, 15 style-convention assertions, 28 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.11 → 1.2.12):

- **Number Extractor gains field extraction and a table view** — The left sidebar adds Field extract and an Auto-convert option enabled by default. Fields can be extracted in bulk from JSON arrays, wrapper objects, JSON Lines, JSON embedded in surrounding text, loose JS object literals and plain key-value text. A single field keeps the CSV / list output, while multiple fields automatically switch to the Table view placed after List. Tables support copy and export, with a single Export button opening a menu to choose TXT or Excel, and the table container no longer leaves a borderless blank area below the last row.
- **Content search fixes and interaction polish** — Fixed data hits being missed in key+database scope when a key name already matched; a key matching both key name and data is now merged into one result that keeps its data contexts. Restored labels and placeholders in the search inputs, moved Search immediately after the Keyword field, and removed the "conditions changed, press Enter" hint. Native `title` tooltips in results are replaced with the custom tooltip, and result text sizes now follow the global font-size setting.
- **Unified pill control states** — Tree / Flat, type and scope filters, sort segments, settings segments and other pill controls now share global pill state tokens (unselected hover, solid accent active state with inverse text, darker active hover) across all light, dark and art skins.
- **Full regression** — typecheck, 57 unit test files (56 passed, 1 fully skipped; 520 tests passed, 50 skipped because they require a local Redis), 3,931 i18n keys across six languages, 15 style-convention assertions, 27 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.10 → 1.2.11):

- **Simplified content search panel** — Removed the labels and helper copy above the Prefix / Keyword inputs and the placeholders inside both inputs for a more compact form, while keeping `aria-label` for accessibility.
- **English-only type filters** — Type chips now display only the Redis type names `string / hash / list / set / zset / stream`, without Chinese descriptions.
- **Full regression** — typecheck, 56 unit specs (55 passed specs, 509 tests passed; 50 skipped because they require a local Redis), 3,909 i18n keys across six languages, 15 style-convention assertions, 27 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.9 → 1.2.10):

- **Redis full-database content search (Scheme A inline view)** — A search entry with an icon now follows Tree / Flat / Favorites in the view bar above the key list. Enter a prefix (e.g. `PARTY:`) and keyword (e.g. `598153`) to search key names and data content across all Redis types under that prefix. Supports key+database / key-only / data-only scopes, type and hit-location filters, streaming results in a virtual list with hit locations and highlighted snippets, and opening a hit in the normal value viewer on the right. The key pane minimum width is raised to 450px and type chips wrap at narrow widths.
- **Search performance and background experience** — The main process uses a separate read-only connection with `SCAN MATCH <prefix>* COUNT 2000` so normal connections stay responsive. Limits: 128KB per string read, up to 5,000 elements per collection/list/stream, two hit contexts per key, and a 180-second scan budget; truncated results are marked partial or capped. Live progress shows percentage, scanned/total keys, elapsed time, speed and hit count; stopping keeps results already found. Collapsing the panel keeps a background scan pill with progress and shows a completion toast; DB switch or disconnect cancels the scan automatically.
- **Windows installer installation details fix** — Restores NSIS detail printing in the install section (electron-builder disables it by default), so the vermilion installer progress page's "Installation details" list is no longer empty. Adds real stage records: start, install directory, environment check, previous-version check and extraction, config restore, shortcuts, PATH and completion.
- **Full regression** — typecheck, 56 unit specs (55 passed specs, 509 tests passed; 50 skipped because they require a local Redis), 3,912 i18n keys across six languages, 15 style-convention assertions, 27 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.8 → 1.2.9):

- **ZSet global query overhaul** — Exact member lookup and range queries move into the "More actions" menu and prefill from the current list filter. Exact results consistently show raw member, raw score, global rank/total and read time (missing members keep a placeholder score, unranked/total and read time), and Unix second/millisecond scores can be read as local time. Editing the input invalidates old results immediately; lookups and neighbors run in the query's database and report a change instead of mixing databases when the DB or connection changes.
- **Range query redesign** — The form is now a two-column layout (range type / time unit, start time / end time) with Today below the time pickers and inclusive-min/max checks side by side. The result card mirrors exact lookup with query criteria, match summary and read time; the list notes "read in descending score order, up to 100 per page, without loading the whole set", with a wider, left-aligned match index column.
- **Shared date-time picker** — A new theme-token `DateTimePicker` (calendar + hour/minute/second panel, date or date-time modes, seconds, Today/Now and keyboard support) replaces native date inputs in ZSet range queries, the TTL deadline and key batch generation, with six-language copy.
- **Read-only lock hints in connection panel** — The lock explanation now appears at the top of the connection hover panel in both expanded and collapsed states; collapsed rail items no longer use the global tooltip and show the same panel instead.
- **Toolbox "Snapshot diff"** — "Read-only compare" is renamed to "Snapshot diff" across title, description, keywords and roadmap, making clear it only reads both snapshots and never writes, syncs or writes back. Export-scope submenus gain a back button to the main menu and fit-content width, and the redundant loaded-count hint is removed.
- **Full regression** — typecheck, 55 unit specs (503 passed, 50 skipped because they require a local Redis), 3,856 i18n keys across six languages, 15 style-convention assertions, 27 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.7 → 1.2.8):

- **Same-engine snapshot compare (roadmap R06)** — A new "Snapshot diff" tool in the toolbox lets you pick two connections of the same engine (Redis or Memcached, with separate Redis database numbers), enter a key and read left-then-right read-only snapshots for comparison without writing, syncing or writing back. Redis supports String, JSON text and Hash; Memcached supports text, JSON and readable metadata (flags, byte count, TTL). Results show source, read time, TTL, completeness and diff details: JSON is compared semantically while preserving numeric lexemes so large integers are not misjudged, with path-level diffs; Hash shows field-level diffs; text shows the first differing offset and line-level diffs.
- **Conservative verdicts and read-only boundary** — Strings over 2 MiB, Hashes beyond 2,000 fields, unsupported types (List/Set/ZSet/Stream), unknown TTLs, read failures and incomplete content are never reported as identical. Comparing adds no write or sync path, and read-only protected connections remain readable.
- **Full regression** — typecheck, 51 unit specs (477 passed, 50 skipped because they require a local Redis), 3,847 i18n keys across six languages, 15 style-convention assertions, 27 e2e smoke assertions, production build and CSP check all pass.

Earlier release (1.2.6 → 1.2.7):

- **Six-language UI and linked global settings** — Japanese, Korean and Russian interfaces join Simplified Chinese, Traditional Chinese and English (with a follow-system option), synced across the language menu, main-process messages and validation scripts. Global settings now cover language, connection defaults, dangerous-command confirmation, full-database search limits, value auto-refresh, metrics/slow-log refresh windows, automatic update checks, layout reset, expanded-tree state and toolbox cleanup, wired into the key browser, CLI, connection dialog, metrics and slow log pages.
- **ZSet data accuracy and complete export (roadmap R01–R03)** — ZSet members and score strings are preserved verbatim (leading/trailing spaces, quotes, newlines, empty members and high-precision scores). Global rank is separated from local filtering and stays accurate under ascending/descending order, filters and member-name sorting. Copy and export distinguish full data from loaded-only ranges; timeouts, cancellation or unfinished cursors no longer fall back to the first page. Covers ZSet, Hash, List, Set, Stream, chunked String, key lists and favorites.
- **Exact ZSet lookup and range queries (roadmap R04)** — Query a member's score and global rank directly, or query by score or local-time range with explicit Unix seconds/milliseconds, a Today shortcut and DST boundary handling; 100,000-member sets are queried without scanning all members.
- **Connection-level read-only protection (roadmap R05)** — Redis and Memcached connections gain independent Environment and Read-only protection settings. New production connections enable protection by default, switching environments never turns it off silently, and the connection list, tabs, value viewer and CLI show environment labels with a lock badge. The main process checks the target connection's latest configuration and blocks every write/mutation entry point, CLI write/unknown commands, scripts/function calls and bulk writes on both engines. Bulk tasks stop dispatching further batches and report succeeded, failed, not executed and unknown results separately without claiming a rollback. Cloned connections inherit protection, and overwrite imports never silently remove existing protection.
- **Markdown editor file drop** — Drop `.md` / `.markdown` / `.txt` files straight onto the editor; a drop mask appears while dragging and releasing imports the file, replacing the editor content. Non-text files or oversized files show an error and leave existing content untouched.
- **Full regression** — typecheck, 47 unit specs (436 passed, 50 skipped because they require a local Redis), 3,751 i18n keys across six languages, 15 style-convention assertions, production build and CSP check all pass.

Earlier release (1.2.5 → 1.2.6):

- **Windows installer "Vermilion Mark"** — a new self-drawn three-page setup wizard (Prepare / Installing / Finish). Closing the window or pressing Alt+F4 during installation now asks for confirmation before aborting, and the progress page advances automatically to Finish at 100%; the uninstaller keeps the native theme.
- **Timestamp hint polish in the value viewer** — clock buttons now sit in the operation column for hash fields and zset scores instead of inside the value cell; zset members no longer show a clock, and the operation column is widened to fit copy, edit and timestamp hints together.
- **Full regression** — typecheck, 36 unit specs (371 passed, 35 skipped because they require a local Redis), 3,564 i18n keys, 15 style-convention assertions, 27 e2e assertions, production build and CSP check all pass.

Earlier release (1.2.4 → 1.2.5):

- **Inline timestamp hints in the value viewer** — when a Redis hash field or zset member/score is a complete 10-digit Unix seconds or 13-digit Unix milliseconds value and its field name or key name has time semantics, a clock icon appears next to the raw value; hover, focus or click to see the local time, UTC offset and seconds/milliseconds unit without changing the cell text, sorting or copied values. Stale tooltips are cleared on auto-refresh, tab switches and virtual-row reuse, and IDs, amounts, counts and TTL-like names are left alone.
- **Official site refresh** — the home page now showcases product highlights and usage examples, all 31 tools and 18 skins, with new palette, workspace and per-skin screenshots.
- **Full regression** — typecheck, 36 unit specs (370 passed, 35 skipped because they require a local Redis), 3,564 i18n keys, 15 style-convention assertions, 23 e2e assertions, production build and CSP check all pass.

Earlier release (1.2.3 → 1.2.4):

- **4 new non-solid artistic skins** — the dark "Peacock Brocade" (`plume`) skin and three light skins — "Sky Voyage" (`drift`), "Daisy Letters" (`camomile`) and "Misty Ferry" (`shoal`) — join the lineup, bringing the total to 18 themes and skins (6 base palettes + 12 artistic skins), with full artwork, palette thumbnails, custom icons, trilingual names and light-tile shadow tuning.
- **Palette panel upgrade** — widened to 396px with a 5-column stone grid (falling back to 4 columns on narrow viewports) that fits all 18 skins plus Auto; hover previews live, click saves, and restarts restore both the skin and its light/dark scheme.
- **Full regression** — typecheck, 35 unit specs (365 passed, 35 skipped because they require a local Redis), 3,564 i18n keys, 15 style-convention assertions, 23 e2e assertions, production build and CSP check all pass; 18 themes across 31 tools and core pages (648 page snapshots) passed the skin audit with no JS errors, horizontal overflow or missing theme variables.

Earlier releases (1.2.0 → 1.2.3):

- **14 themes and skins** — keeps Dark, Light, Ocean, Phosphor, Mint and Berry, adds 8 non-solid artistic skins (Silk, Orrery, Polar, Stardust, Iris, Soda, Apricot, Moss), and retires the old Solarized, Sakura, Mist, Forest and Aurora palettes. Muted text, brand mark and selected-row contrast were tuned across light and dark themes; the skin picker now uses a visual palette grid and legacy settings migrate automatically.
- **Toolbox expanded to 31 built-in tools (7 format, 8 convert, 6 crypto, 10 dev)** — adds Encoding, MD5, Text Compare, JSON Compare, Cron, UUID, Batch Text, YAML/JSON, Data Masking, QR Code, TTL, Set Compare, Capacity Converter, Batch Key Generator and more. Tools share a unified toolbar, export, draft/recent history, cross-tool "Send to…" handoff and text drag-and-drop.
- **Major tool upgrades** — MD5 adds chunked file hashing, progress/cancel and expected-value verification; Text Compare adds side-by-side/unified views, ignore options, equal-block folding, Patch/JSON Patch and diff navigation; YAML adds multi-document mode with error line/column snippets; QR Code adds text/URL/Wi-Fi/vCard templates plus PNG/SVG export and decoding; Data Masking adds custom rules, hit statistics and draft-off-by-default; Cron/TTL add time zones and countdowns; Batch Text adds regex filter/replace with diff preview.
- **Full regression** — typecheck, 35 unit specs (365 passed, 35 skipped because they require a local Redis), 3,560 i18n keys, 15 style-convention assertions, 15 e2e assertions, production build and CSP check all pass; 14 themes × 31 tools (504 page snapshots) passed the skin audit with no JS errors, horizontal overflow or missing theme variables.

Earlier release changes (1.1.14 → 1.2.0):

- **The toolbox now ships 17 built-in tools** — alongside the JSON viewer, timestamp converter, number extractor, Simplified/Traditional Chinese converter and password generator, it adds Markdown editor, Base64 encode/decode, radix converter, image to Base64, CSV/JSON converter, JWT decoder, regex matcher, key & signature tools, XML formatter, PHP array to JSON, SQL formatter and a WebSocket debugger. Every tool opens in its own tab and the panel supports search, category filters, drag-and-drop custom ordering and a full trilingual UI.
- **WebSocket debugger** — real WebSocket connections and a demo mode, 5-second connect timeout, 15-second heartbeat, exponential-backoff auto-reconnect with manual cancel, 9 quick templates, send history, search highlighting, pause-and-buffer, message statistics, and log export (all / received) with a save-path picker.
- **Panel and interaction polish** — category filters and the pager now share one row, with extra categories collapsing into a "More" menu when space runs out; tool descriptions in the footer wrap instead of truncating; spacing, nine skins and light/dark themes are unified; native `title` tooltips were replaced by the app's shared tooltip layer.
- **Full regression** — typecheck, 355 unit tests (320 passed, 35 skipped because they require a local Redis), i18n check, style conventions, production build and 11 e2e assertions all pass.

Previous release (1.1.13 → 1.1.14):

- **Select all in bulk key operations** — In both the Redis and Memcached key browsers, entering selection mode now shows a bar at the bottom of the key list: on the left, a tri-state "Select all" checkbox (unchecked / indeterminate / checked) with its label; on the right, "Current list: N keys". The top action bar stays unchanged. Select all covers only the current list (local filter results or all-database search hits) and never triggers a server-side full scan; clicking again in the all-selected state clears the current list, a partial selection shows the indeterminate state and fills in the rest on click, and picks outside the current list survive filter changes.
- **Parity across engines and views** — The Memcached key browser mirrors the same bottom select-all bar in tree and flat views; a new semantic `minus` icon renders the indeterminate state; the tooltip switches between "Select all N keys in the current list" and "Deselect all"; the button is disabled when the list is empty.
- **Full regression** — typecheck, 355 unit tests (320 passed, 35 skipped because they require a local Redis), i18n check, style conventions, 11 e2e assertions, and a headless-browser probe (24 assertions covering the bottom select-all bar on Redis with 87 keys and Memcached with 12 items) all pass.

Previous release (1.1.12 → 1.1.13):

- **Context menu on Favorites** — right-clicking a favorite opens the same menu as the key browser: View value / Copy name / Copy value / Copy as command / Remove favorite / Rename key / Set TTL / Delete key (Memcached has no TTL, so one item fewer). Rows whose key no longer exists leave only "Copy name" and "Remove favorite" enabled, with the rest greyed out.
- **Cross-DB actions honor each entry's DB** — copy value, copy command, rename, set TTL and delete all run against the DB stored on the entry: the main process selects that DB, runs the operation, then restores the connection's previous DB, so the current view never jumps. A successful rename migrates the favorite to the new key name instead of leaving a permanently stale row.
- **Fix: lookupKey left the connection on the wrong DB** — batch-reading key type / TTL on the Favorites page used to leave the connection parked on another DB, so later DB-less delete / TTL / read calls could hit the wrong one; the previous DB is now restored.
- **Fix: concurrent SELECT cross-talk** — concurrent metadata reads on the Favorites page overwrote each other's `SELECT`, so a key could resolve against the wrong DB. DB-scoped operations are now serialized per connection, so concurrency no longer crosses DBs.
- **Full regression** — typecheck, 355 unit tests (including cross-DB read / rename / TTL / concurrency cases on a real Redis container), i18n check, style conventions, production build, 11 e2e assertions, and mock-browser verification of the context menu all pass.

Previous release (1.1.11 → 1.1.12):

- **Delete keys straight from Favorites** — the lone "remove from favorites" icon at the end of each row is now a hover / keyboard-focus action bar with "Remove favorite | Delete key" (collapsing to icon-only with tooltips when the panel is ≤320px). The confirmation shows key name, DB, type and remaining TTL, plus value size on Memcached. Deletion uses an explicit DB channel: the main process selects that DB, deletes, then restores the connection's previous DB, so a favorite outside the current DB cannot be deleted from the wrong one. On success the favorite is kept and marked "key no longer exists" instead of being silently pruned.
- **Create keys with empty content** — Redis container types (hash / list / set / zset / stream) do not exist without elements, so "initial content" used to be effectively required. Leaving it empty now writes a `__placeholder__` element (`__placeholder__::0` for zset) so the key can be created immediately; both the hint and the success toast say where it came from. A string key still becomes an empty string; hash input that is non-empty but entirely malformed still reports the original error instead of silently gaining a placeholder.
- **zset scores display in shortest round-trip form** — the server formats scores with `%.17g`, rendering 14912738.8 as 14912738.800000001. Scores now display as 14912738.8 while the tooltip keeps the raw value; copying a score, copying a ZADD command and the edit dialog still use the original string, so no rounded value is ever written back to Redis.
- **Full regression** — typecheck, 335 unit tests (including a cross-DB deletion case on a real Redis container), i18n check, style conventions, production build, 11 e2e assertions, and mock-browser verification all pass.

Previous release (1.1.10 → 1.1.11):

- **Fix: refreshed list still showed old data after adding an element** — refreshing the selected key used to pin the read limit to "how many items were already loaded". zset members are ordered by score, so a new member landed outside that read window and small keys kept showing only the previous rows. Now the larger limit is reused only when you actually paged further; otherwise it falls back to one default page, which is guaranteed to include the new element. list / set / hash benefit the same way.
- **Fix: switching key tabs had the same gap** — returning to an already-open key via the bottom tab strip re-read with the same limit logic; fixed together.
- **Refactor: page size is now a shared constant** — the renderer's "did the user page further" check and the main process read use one value instead of two copies that drift apart.
- **Hint: type badge explains key-and-prefix nodes** — when a tree node is both a key and a prefix, its tooltip now appends "This node is both a key and a prefix", so the badge no longer conveys only the type.

Previous release (1.1.9 → 1.1.10):

- **Security: CLI credential redaction** — passwords in `AUTH` / `HELLO ... AUTH` are masked to `***` in the operation log, CLI history, session echo, and mock (execution still uses the original), no longer persisted in plaintext.
- **Security: SSH private keys encrypted at rest** — private keys get the same enc2 treatment as login passwords; legacy plaintext keys auto-migrate on read; the "rename-only save preserves old ciphertext" protection now covers keys too.
- **Fix: main connection port validation** — invalid ports (0 / 65536+ / non-integer) show an inline error and disable submit, with a backstop at both engines' connect/test entry, instead of a misleading network error.
- **Fix: hidden tabs stop auto-refresh** — a tab you switched away from no longer hits Redis every 5s in the background (saves SSH tunnel traffic); it resumes on return without clearing state.
- **Fix: production bundle no longer crashes in a plain browser** — dist served from a static server shows a friendly notice instead of a raw TypeError; the first-frame theme script now writes data-scheme, eliminating the production CSP inline-style violation.
- **Perf: key memory analysis runs 4 pipeline batches concurrently** — 2000 keys over SSH drop from 20 round-trips to 5 rounds.
- **Build: fonts vendored, geist/next removed (-203MB of dependencies) + Electron 45.3.4** (eMudhra certificate-trust hardening + Chromium 156.0.8078.100); trimmed 13 groups of dead dialog CSS (-49KB in the bundle).
- **Misc**: tree-expansion snapshots pruned on connection removal; connection:status covers Memcached; update feed restricted to https.
- **Full regression**: 26 specs / 292 tests (23 new), 1695 i18n keys, 15 style assertions, 11 e2e assertions, type checking for both projects all pass; browser-verified on both dev and production channels plus a packaged build.

Previous release (1.1.8 → 1.1.9):

- **Global settings redesigned as a side-panel layout (Scheme A)** — left group navigation (icons + count badges + accent indicator bars), right pane shows only the active group; all four groups share a fixed body height so the dialog no longer jumps when switching groups; the network-proxy group is folded into the new layout.
- **Dialog wheel fix: only the right pane scrolls** — content areas with a scrollbar now respond to the mouse wheel; in the settings dialog the left navigation stays fixed and overflow scrolls only inside the right pane, instead of dragging the navigation along in short windows.
- **Wheel dead-zone root cause fixed + global rule** — when a nested scroll container does not itself overflow, `overscroll-behavior: contain` cuts the wheel's scroll chain to outer scrollable ancestors per spec (nothing scrolls even though no listener calls preventDefault). Removed the same pattern in six more places (URI batch / import preview / issues / slowlog / Lua result / tree value); the rule is now documented: contain belongs only on the outermost scroll boundary.
- **Full regression**: 24 specs / 269 tests, 15 style-convention assertions, type checking for both projects all pass; browser-verified tall/short windows × four-group switching keep the dialog size constant (576 / 420px), the left navigation never moves, right-pane wheel up/down works, and the connection dialog's input-wheel chaining plus scrolling after expanding SSH both work.

Previous release (1.1.7 → 1.1.8):

- **Fix: manual proxy with an empty address bounced back to Off** — switching to Manual while the address was still empty made the settings validator treat "manual + empty" as invalid and converge it back to Off, snapping the user's choice away. Mode selection is now decoupled from address validation: empty or invalid addresses keep Manual mode (the input stays visible and editable, the original value stays correctable), while the effective proxy config still falls back to direct for empty/invalid addresses so a broken config can never hang the update channel.
- **Settings segmented selection color follows the skin** — the global-settings segmented controls used a gray elevated background for the selected item (nearly identical to the groove in most skins, making selection invisible). Now accent-soft background + accent text + brand inset stroke + lift shadow, the same skin-variable semantics as the value toolbar and tree view, following all nine skins automatically.
- **Full regression**: 24 specs / 269 tests, 1687 i18n keys, 15 style-convention assertions, type checking for both projects all pass; browser-verified Manual mode stays put with an empty address, and selection colors track five skins (Sakura / Phosphor / Ocean / Berry Pop / Dark) correctly.

Previous release (1.1.6 → 1.1.7):

- **Network proxy in global settings** (optional, off by default = direct connection, preserving existing behavior): three modes — Off / Follow system / Manual. Manual addresses accept `http://` / `socks5://` (protocol optional, paths and credentials stripped automatically), saved on Enter or blur, preserved when switching modes; invalid configs converge back to direct.
- **Auto-detect local proxy**: one click probes system proxy settings (Windows registry) / environment variables / session proxy resolution (including PAC); a detected proxy is filled in automatically and the mode switches to Manual, with a source note.
- **Updates go through the proxy**: version checks and installer downloads (including blockmap differential chunks) follow the setting, applied immediately on save without restart; the proxy only affects the update channel, never Redis / Memcached connections.
- **Full regression**: 24 specs / 268 tests (23 new proxy-rule unit tests), 1687 i18n keys, 15 style-convention assertions, type checking for both projects all pass; browser-verified default-off, mode switching, detect-and-fill, Enter-to-save, persistence across reopen, and address retention.

Earlier (1.1.5 → 1.1.6):

- **Tree-structure view for string values (Redis + Memcached)**: the format menu gains a "Tree structure" option — valid JSON objects/arrays convert to a tree with ± collapse boxes, │├└ connector lines, semantic type icons (object blue braces / array purple brackets / string blue dot / int green / bool yellow / null red) and structural counts `{Object:n}` / `[Array:n]`. Defaults to fully collapsed (the capsule's selected state tracks expansion); expand/collapse are icon-only segmented capsules; subtrees render lazily so huge JSON only pays for what is expanded. Long strings are truncated with a "View" dialog built on the shared DialogShell (raw / pretty-JSON toggle, word wrap, char/line/byte stats, copy). Non-JSON or scalar values get a readable error.
- **Skin refresh**: Forest / Aurora retired; **Phosphor** (dark) and **Berry Pop** (light) join the lineup. Existing settings migrate automatically (forest→phosphor, aurora→berry); the total stays at nine skins.
- **CSS slimming**: removed 604 legacy dual-form selectors left over from the Vue port (two full className scans confirmed zero same-element hits; 26 rules with real dual-mount usage kept). Source 414KB→397KB, built CSS 346KB→339KB, zero visual regression.
- **Full regression**: 23 specs / 245 tests (27 real-Redis integration tests skip without the disposable instance), 1670 i18n keys, 15 style-convention assertions, type checking for both projects, production build and CSP validation all pass; browser-verified tree expand/collapse, long-value dialog, skin switching, context menus and settings dialog with no style regression.

Earlier (1.1.4 → 1.1.5):

- **Performance pass (main process)**: very large string values now load in segments via STRLEN + GETRANGE (2MB first page, 2MB per continuation, 32MB hard cap for copy/export whole reads; multi-byte UTF-8 characters are never split across segments), so a single huge key can no longer exhaust memory and IPC. Binary reads probe the size first and fetch only the capped range; gzip / zlib decompression is now asynchronous (no longer blocks the main-process event loop). Whole-key saves run atomically in MULTI with 500-element chunking, and stream rewrites take a single round trip. Seven micro-operations (add member / delete element / rename, etc.) are merged into one pipeline each (saving 2–4 RTTs per action over SSH tunnels); renames use RENAMENX to keep the no-overwrite guarantee.
- **Bulk operations moved into the main process**: delete / TTL / prefix-rename now start with one IPC call and execute in chunks in the main process — a 1000-key task drops from 1000 IPC round trips to 1. Per-key failure details, cancellation (stops at the next chunk boundary) and list synchronization are preserved; the operation log writes one summary per task.
- **Main-process IO & Memcached**: operation / error logs use an async append queue (flushed before quit), error-log pruning runs once a day, and settings are cached in-process. Memcached response buffering switched from "full copy + rescan from zero per chunk" to a chunk list with incremental scanning — large-instance metadump goes from O(n²) to O(n).
- **Performance pass (renderer)**: the store supports batched writes (one broadcast) and per-field subscriptions; the six overview cards now subscribe only to the fields they actually read — CLI output / search progress no longer re-render the metrics card. JSON prettifying is cached per value; load-all assigns in batches; key-tree sorting reuses a single Intl.Collator; Pub/Sub and keyspace message streams are coalesced per animation frame; the mock data module is stripped from production bundles.
- **Key tree virtualization**: visible rows are flattened by collapse state and rendered in fixed-height slices — with thousands of keys fully expanded, only viewport rows stay in the DOM (measured: 39 rows → 31 rendered). Expand / collapse, tri-state selection and context menus keep their exact semantics.
- **Componentization**: the three giant components (ValueViewer / KeyBrowser / MemcachedKeyBrowser) were split into four focused sub-components (726 lines: dialog set, context menu, tree row, viewer bits) — rendering moved, state ownership unchanged.
- **Historical bug fixed**: inserting a list element BEFORE a position restored the sentinel at the wrong index, overwriting the freshly inserted value and leaving the sentinel string in the list — caught by the new integration tests, fixed with atomic MULTI execution and a corrected restore index.
- **GitHub repository entry points**: a repository icon after the brand version in the top bar and a "Source repository" button on the home page, opened through the main process's https + github.com allowlist.
- **Full regression**: 23 specs / 261 tests (including 27 real-Redis integration tests on a disposable Docker instance), 1656 i18n keys, 15 style-convention assertions, type checking for both projects, production build and CSP validation all pass; browser-verified tree virtualization slicing, tri-state selection, context menus, and CLI running alongside live metrics sampling.

Earlier (1.1.3 → 1.1.4):

- **Full-db search stats panel: scrollbar no longer bleeds through**: the earlier fix stayed inside the scroll container (full-width patch + top-pin), but the native scrollbar thumb belongs to the scroll layer and always painted over the panel's top-right corner — no z-index / background / negative margin could cover it. The panel is now moved out of the scroll layer: `.key-list` becomes a flex container that no longer scrolls itself; the list content is wrapped in an inner `.key-list-scroll` (overflow-y:auto) that owns the scrollbar, so the thumb paints only on the inner layer's right edge and never overlaps the panel. The panel stays top-pinned and full-width, and remains stable when the detail pane is narrow. Redis key browser only; Memcached untouched.

Earlier (1.1.2 → 1.1.3):

- **TypeScript 7.0.2**: build and type checking now use the native compiler; `tsconfig` `paths`
  use the new relative form, and type checking for both projects plus the production build pass.
- **CLI output / input fix**: React Compiler cached the session lookup outside the tab tree, so
  the CLI always subscribed to the global store. It now subscribes to `activeTabId` explicitly
  and resolves the session by id, so results appear immediately and the input re-enables after
  every run.
- **i18n checker migration**: TypeScript 7 no longer exposes the JS compiler API; the checker now
  uses `@babel/parser` while keeping the same key, placeholder and source-reference checks.
- **Full regression**: 21 specs / 211 unit tests, 6 e2e scenarios / 11 assertions, 1653 i18n keys,
  style conventions, type checking for both projects, production build and CSP validation all pass.

Earlier (1.1.1 → 1.1.2):

- **Metrics hero chart**: the "Monitor" tab of the Redis and Memcached overview is rebuilt
  from a grid of six mini sparklines into a "hero chart + mini cards" layout — the hero chart
  shows the memory trend with a mean baseline, per-stage and global peak markers, and quota
  share, while five mini cards cover ops/sec, clients, hit rate, total keys and evictions.
  The three-state sampling flow and the clear action are redone, all three languages updated,
  and the old sparkline grid removed.
- **Slow-log fingerprint workbench (scheme 11)**: the slow-log tab becomes a fingerprint
  workbench — a 100-entry window, 6 groups per page, virtualised detail rows that load 50 more
  at a time, and a density histogram at the bottom; supports grouping by fingerprint / by
  client, filtering, a stats column, copy, 15 s auto-query and clear.
- **Redis info details switched to scheme A**: a 188px sticky section nav (name + field-count
  badge) on the left and section cards on the right; each section header toggles collapse, and
  clicking the nav expands the target section and scrolls to it smoothly (respecting reduced
  motion); fields flow in multiple columns.
- **Key column yields to the value pane**: fixes the case where a narrow window (< ~808px
  container) kept the key column pinned at 420px and squeezed the value pane down to roughly
  129px; it now uses `max(260px, min(keyBrowserWidth, calc(100% - 368px)))` so the value pane
  keeps a stable 360px. Redis key browser only.
- **Info details narrow mode via container query**: when the details pane narrows (due to
  split-pane dragging, even with a wide viewport), the section nav moves from a left column to
  a top row — switched from `@media` to `@container`.
- **CI style-convention static check + minimal e2e**: adds `style:check` (15 source-level
  assertions on lift-shadow geometry, the 9 skins' alpha distribution, the pill whitelist, the
  selected-state outline, and Tailwind layer-external overrides) and `test:e2e` (6 scenarios /
  11 CDP assertions, no screenshots), wired into CI.

Earlier (1.1.0 → 1.1.1):

- **Electron 45 upgrade**: 33.2.1 → 45.2.2 (Node 20 → 24 / Chromium 130 → 156),
  `@types/node` bumped to 24, `engines.node` now requires ≥ 22.12.0.
- **CSP regression fix**: since Electron 45 a `file://` main document also triggers
  `onHeadersReceived`, so the header CSP combined with the meta CSP blocked the first-paint
  theme script; production now relies on the meta CSP alone and no longer flashes between
  light and dark on startup.
- **csp-hash normalisation**: normalises CRLF → LF before hashing, fixing a mismatch between
  the Windows build hash and the browser's computation.
- **Connection import dialog**: restores `defaultPath` and remembers the last directory,
  matching the pre-Electron-43 experience.
- **M6 Lua scripts**: scripts are saved by name under `scripts/*.lua` in the app directory,
  falling back to the config directory when unwritable; adds name-length and illegal-character
  validation; the old `lua-scripts.json` migrates automatically on first launch.
- **Engineering and docs**: adds the architecture map, pitfalls cheat-sheet, Cult UI component
  reference, development conventions (17-point checklist) and an optimisation roadmap; adds two
  validation scripts — a static Electron-upgrade pre-check and a CSP runtime CDP probe.

Earlier (1.0.11 → 1.1.0):

- **TTL countdown**: the key list and the value pane tick down each key's remaining lifetime
  every second; when it reaches zero the client re-checks with the server — an expired key
  leaves the list and the value pane clears instead of showing a cache that no longer exists.
- **Key favourites / bookmarks**: tree and flat views share one favourites component, and each
  saved row can be removed on its own. The status bar under the key browser summarises saved
  keys, filter hits and detected value formats; grouping follows the global key separator.
- **Value format decoding**: decodable payloads are detected automatically (JSON, JWT, Base64,
  PHP serialized, gzip, zlib, images, hex, MessagePack) and reported in the status bar; the
  viewer switches between raw and decoded output, identically for Redis and Memcached.
- **CLI enhancements**: a 370-command catalogue with context-aware completion and
  per-connection history (200 entries); the completion panel opens while typing and has a
  close handle and adaptive width, and the output can be copied or cleared.
- **Stream administration**: consumer groups with per-consumer detail, PEL inspection with
  `XACK` / `XCLAIM`, single-entry `XDEL` and `XTRIM`; controls hide automatically on Redis
  versions that do not support them.
- **Lua runner**: a global script library with named saves and single / bulk delete
  (100 scripts, 256 KB each); scripts run with KEYS / ARGS, an `EVAL_RO` read-only switch,
  `SCRIPT KILL` while running, and result truncation at the shared limit.

Previous release (1.0.10 → 1.0.11):

- **Installer rebuilt as a three-step wizard**: install runs "Prepare → Installing →
  Finish", uninstall runs "Options → Uninstalling → Finish", with a step bar pinned at the
  top of every page. The Prepare page gathers the environment self-check, the install
  location (native folder picker) and the shortcut / PATH checkboxes — desktop and Start
  Menu are on by default, "add to user PATH" is off by default.
- **Larger wizard window**: the inner page grows from the template's 450×210 to 600×315 and
  every control is re-laid-out for the new canvas; the step dots and the finish badge are
  clipped round by the window region plus a glyph, replacing the pre-rendered bitmaps that
  faked transparency with a filled background.
- **Uninstall keeps configuration by default**: `config/` is moved to
  `Keyper-config` next to the install directory and is picked up again on reinstall;
  it is only deleted when "also delete configuration data" is explicitly ticked on the
  uninstall options page.
- **Upgrades reuse the original directory**: when an existing install is detected the
  location is locked and the kept configuration is reattached, so there are no longer two
  competing directory pickers.
- **Connection hover identity panel**: hovering a connection in the list now shows its
  name, address, engine, SSH tunnel and credential state, replacing the old route through
  the edit dialog that every check required.
- **Fixed empty Memcached values when a response is split across segments**: for replies whose
  header line declares how many bytes follow (`VA <size>\r\n`), the header and the data block are
  often delivered as two TCP segments on Linux / macOS (Windows loopback usually coalesces them). The
  parser accepted the header-only buffer as a complete response and decoded an empty string; the
  framing check now compares against the buffered length and waits for the rest.
- **Official site and download links added at the top of the README.**

Earlier (1.0.9 → 1.0.10):

- **Unified transfer dialogs**: import connections / export connections / import from connection
  string now share one `DialogShell`, so dragging, the close button, focus handling and the
  accessible description behave the same in all three; three copies of the dialog shell were
  removed.
- **Export summary card**: before exporting, the dialog shows the connection count, the Redis /
  Memcached split, the transfer format (`keyper.connections v1`) and the credential state; ticking
  "include credentials" switches the summary to "Included (plain text)".
- **Import preview and switch**: engine tags use the Redis / Memcached brand colours, and
  "overwrite by ID" is a whole-row clickable switch with hover and keyboard-focus feedback; the
  invalid-entry list scrolls within a fixed height instead of stretching the dialog.
- **URI batch rows stay whole**: the list shows exactly seven full rows, with the eighth onward
  scrolling, so the last visible row is no longer clipped.
- **Fixed: import previews expiring early.** The one-time token was consumed before the save, so a
  failed write invalidated the preview and forced another file pick. The token is now released
  only after a successful save, and a failed save can be retried directly.
- **Shared entry validation**: file import and URI batch import use the same field allowlist for
  ports, database numbers, pool sizes and duplicate IDs; runtime fields such as `pinned` and
  `credentialError` are still never written to transfer files.
- **Extracted shared components**: `Tag`, `InlineNotice`, `SwitchRow` and `EngineTag` replace the
  duplicated status pills, notices, switch rows and engine tags in the transfer dialogs.

Earlier (1.0.8 → 1.0.9):

- **Fixed: copy operations were failing.** The permission hardening denied every permission
  probe, so `navigator.clipboard.writeText` threw `NotAllowedError`, and the
  `document.execCommand('copy')` fallback is deprecated in modern Chromium — all 16 copy call
  sites (key name / value / connection address) failed. The policy now allows `clipboard-read`
  by its actual permission name (Chromium requests it as a probe before `writeText` writes);
  every other permission is still denied.
- **Fixed: toasts disappeared instantly.** A 200 ms hide timer in the renderer overrode the
  5–6.5 s duration configured in the store, so a toast flashed for a single frame. The timer is
  gone and visibility is owned by the store alone; the success duration is now 6 s.
- **Value header restored to "type pill | key"**: replaces the three-part masthead layout — the
  first row holds the type pill, the key name and the actions on the right, the second row holds
  `TTL | encoding | size`.
- **Header spacing and alignment**: restored the meta-row styles that had been dropped by mistake
  (14 px between groups, 12 px font size, separate colour steps for label and value) and 14 px
  padding; fixed the right-hand ⋮ button, which sat off-centre because of inline baseline layout.

Earlier (1.0.7 → 1.0.8):

- **Paged loading for large keys**: hash / list / set / zset / stream no longer read everything at
  once. The default page is 500 elements and a key caps at 20,000; "load more" continues by cursor —
  HSCAN / SSCAN for hash and set, offsets for list and zset, and the last entry ID for stream (the
  boundary entry is re-read and dropped for older servers). Refreshing a key re-reads as many
  elements as are already loaded, so a large key does not fall back to page one; members returned
  twice by SCAN are de-duplicated when merging (hash merges by field name).
- **Incremental Redis key-list refresh**: the toolbar refresh calls `refreshKeys()`, rescanning the current
  pattern up to the number already loaded and swapping the list only when the result arrives — no
  clearing and no skeleton flash. Unchanged keys reuse their original object references so rows do
  not re-render; if the selected key is missing from the new result it is verified with a single-key
  lookup before the value pane is cleared (SCAN never guarantees every key in one pass).
- **Virtual scrolling for all five table types**: hash / list / set / zset / stream use `VirtualRows`.
  Row heights vary with content, so each row is measured with a ResizeObserver and cached, the
  viewport is located with prefix sums + binary search, and equal-height spacer blocks fill the
  rest. Rows receive their ref through `cloneElement` with no extra wrapper, so the table's flex /
  grid layout, hover states and sticky footer stay untouched. Below 40 rows everything renders
  (windowing would cost more than it saves); string's line-number view is handled by
  `VirtualStringLines` — exact virtualisation with fixed rows when wrapping is off, and an estimate
  plus generous overscan when wrapping is on, so line numbers always remain.
- **Monitoring charts**: the Redis overview's "Monitoring" tab samples every 2 seconds and keeps up
  to 450 points, with 1m / 5m / 15m windows plus pause / clear; six metrics (memory, ops/sec,
  clients, hit rate, keys, evictions) each get a self-drawn SVG sparkline and the min / max of the
  current range. Cumulative counters (evictions) are converted to a per-minute increase over a
  60-second window, and hit rate is cumulative since server start. The tab and its sample history
  stay alive when switching tabs. Memcached reuses the same sampling and drawing skeleton with
  `stats` as the source: ops/sec is the difference of cumulative command counters (get / set /
  touch / delete / incr / decr / cas) divided by elapsed seconds, and evictions are drawn as a
  per-minute increase.
- **Keyspace notifications**: the overview's "Keyspace notifications" tab lets you toggle the
  `notify-keyspace-events` channel flags (K / E) and type flags (A, g$lshzxetd, m, n) and write them
  back, with a live value preview; A is an alias for g$lshzxetd, so its types show as implicitly
  selected. Listening uses a dedicated subscriber connection (a connection in subscribe mode cannot
  run ordinary commands, and it is independent from Pub/Sub) and subscribes to the `keyevent`
  channel only — it mirrors `keyspace`, and subscribing to both would push two events per action.
  The stream keeps the latest 200 events, auto-scrolls to the bottom and filters by event / key /
  channel; switching connections or leaving the overview unsubscribes, leaving no ghost connection.
- **Memcached batch operations**: after entering batch selection in the key browser, the action bar
  offers TTL, prefix rename and batch delete; delete asks for confirmation first. The value area
  becomes `MemcachedBulkOpsPanel` (same skeleton as the Redis batch panel): the list is searchable
  and sortable by key / TTL / size / state, each row shows its current and target value, and
  execution walks the list one key at a time and can be stopped midway. Prefix rename only touches
  matching keys; an existing target is skipped and marked failed instead of being overwritten.
  When the task ends the key list is refreshed with a single broadcast, not once per key.
- **In-app incremental updates**: electron-updater is wired into the home page update entry and the
  bottom-bar status popover to download and install directly. Downloads are differential via
  blockmap — only blocks that differ from the local installer are transferred — with percent,
  transferred / total and speed; hiding the popover does not stop the download and the bottom-bar
  progress restores it at any time. A discovered update only lights a badge, supports skipping the
  version or scheduling a reminder, and defaults to manual confirmation after download while still
  offering an explicit install-on-exit choice. Unpackaged builds skip it.
- **GitHub Actions CI and release pipeline**: push / PR runs i18n checks, type checking, unit tests
  and a build; pushing a `v*` tag builds NSIS on Windows and publishes a Release (with `latest.yml`,
  blockmap and `app-update.yml`). A tag that does not match `package.json` fails immediately.
- **Smaller installer**: Electron runtime locales are cut from 50+ to the three the UI actually uses
  (en-US / zh-CN / zh-TW / ja / ko / ru), and renderer dependencies moved to devDependencies so asar contains only
  production dependencies. The installer drops from 84.0 MB to 75.4 MB (-10.3%) and app.asar from
  18.9 MiB to 3.7 MiB.
- **Connection import/export**: the sidebar-header import/export button (transfer icon) and the home
  page's "Import from connection string" share the same dialogs. Export writes a format-tagged JSON profile (both engines
  plus multi-hop SSH, credentials stripped by default with an explicit opt-in and confirmation).
  Import shows a per-entry preview first (conflicts / connected / invalid entries / credential
  badges), creates new IDs by default, can overwrite by ID while skipping connected entries, and
  batch URI import accepts comments, caps at 200 lines, reports errors per line and imports only the
  valid ones.
- **Renderer sandbox and CSP hardening**: `sandbox: true` is enabled, so neither the renderer nor the
  preload can reach `require` / `process` / `module` / `Buffer`; capabilities are exposed only through
  `contextBridge`. A strict `Content-Security-Policy` is applied (scripts via sha256 hash, styles
  without `unsafe-inline`) — in production through a `<meta>` tag in the built HTML (headers do not
  apply to `file://`), in development through a second policy injected by the main process that
  allows HMR. In-app navigation and `<webview>` attachment are blocked, all permission requests are
  denied, and external links are limited to https URLs on GitHub.
- **Monitoring no longer samples by default**: the "Monitoring" tab on the overview now starts
  sampling (one read every 2 seconds) only after an explicit "Start". Three states are distinguished
  (never started / sampling / paused) and the button label follows; merely opening the overview no
  longer polls in the background.
- **electron-builder upgraded to 26**: no config changes required, installer size down another 3.53%.

Earlier (1.0.6 → 1.0.7):

- **Unified hover shadow for icon buttons across the app**: 15 kinds of icon-only buttons — refresh /
  new key / dialog close / more actions / sidebar new and collapse / sidebar expand / tab overflow /
  top-bar icons / window controls / key row delete / bulk-panel row actions / value row actions /
  search-history delete / theme and language switch / notification close — now lift on hover, sharing
  `--lift-shadow` with tabs and connection tiles (a layered double shadow that rises vertically with
  no movement). All nine skins follow automatically, and only the shadow is added — each button keeps
  its own accent-fill or red-close hover.
- **Connection tiles use a layered double shadow**: a 1px near shadow defines the outline while a wide
  blurred shadow with negative spread settles under the card for depth. Values are grouped by light
  and dark themes (light backgrounds switch to a cool slate ink so pure black does not look dirty on
  white).
- **Tabs and key-browser mini buttons share the tile shadow**: hover and selected states use the same
  shadow level, and the selected state adds shadow only — no inset outline, which belongs to the
  connection tile's selection semantics.
- **Memcached key browser state styles completed**: L1 / L2 / expand all / collapse all / batch select
  previously had size only, with no hover or selected feedback; they now match the Redis key browser.
- **English README added**: `README.en.md` mirrors the Chinese edition section by section, table by
  table and screenshot by screenshot, and the two link to each other at the top.
- **Native tooltips replaced across the app**: native `title` attributes in 13 components —
  connection tabs, the slow-log table, the split-pane handle, the value-area bookmarks and their
  "⋯ more" panel, welcome-page buttons, settings paths and five edit dialogs — now use the project's
  `tipProps` instead (OS-drawn tooltips appear after about a second and pop a bright bubble in dark
  themes). This also fixes a nested-tooltip bug: moving the pointer from a bookmark's close × back
  onto the bookmark itself made the tooltip disappear for good.
- **Home-card colours follow the skin**: the card surface was pure white on all nine light skins —
  the override lived inside `@layer components` and was silently beaten by Tailwind's utilities
  layer. It is now computed from panel + page background, and Mint / Mist / Aurora mix in their own
  accent so the three are instantly distinguishable. The feature grid and the info card became
  transparent, separated by dashed lines, with hover using the global `--bg-hover`.
- **Semantic icons on the value-area sub-tabs**: Redis info / slow log / key memory analysis /
  Pub-Sub, plus Memcached stats / settings, now carry an icon before the label, tinted by the tab's
  own text colour.
- **Layout fix**: the + in the "New connection" button sat 1.5px above the text's centre (the
  content layer had no flex and laid out on the baseline); it is now centred.
- **Value header becomes a masthead**: it replaces the previous ticket-stub + watermark — a 9px
  uppercase type eyebrow in that type's badge colour on top, an 18px key name with right-aligned
  TTL / encoding / size beneath, and the ⋮ menu anchored at the top right. The string value toolbar
  also folds its six actions into one segmented control, making the split from the key-level ⋮ menu
  clearer.

Earlier (1.0.4 → 1.0.6):

- **Six-language UI**: Simplified Chinese / Traditional Chinese / English / Japanese / Korean / Russian, switched live from the
  language menu at the top right of the home page and persisted; the first launch follows the OS
  language. Dictionaries moved to semantic keys (`namespace.camelCase`) split into per-language
  files under `lang/`; `MsgKey` is derived from the English catalogue and the other two are
  validated at compile time, with a runtime fallback chain of current language → English → key.
  Main-process strings (errors, logs) follow the setting as well. A new `npm run i18n:check`
  validates key sets, placeholders and source references.
- **Top cards switched to scheme 09 (borderless, typographic)**: the overview cards on the Redis
  and Memcached detail pages drop their border and background, grouping content with whitespace
  and hairlines only; the cards below them are unchanged.
- **Memcached key browsing completed**: full LRU traversal via `lru_crawler metadump`, fixing keys
  still sitting in the WARM segment (e.g. `group:yufei:2030`) that disappeared after a reconnect.
  Older servers fall back to `stats cachedump` and are labelled "may be incomplete". Keys load page
  by page using the global "keys per page" setting, with load-more / load-all mirroring the Redis
  key browser.
- **Startup theme flash fixed**: the saved skin is applied on the first frame instead of being
  overwritten by the default theme while settings are still loading.
- **New brand mark**: a solid red rounded square with a white K (the key's bit), geometrically
  consistent with the in-app logo.

Earlier (1.0.3 → 1.0.4):

- **React 19 and React Compiler 1.0**: build-time automatic memoization with `target: 19` using
  React's own compiler runtime — no extra runtime dependency (bundle +54.7 kB, gzip +23.7 kB).
- **Value tabs kept alive (`<Activity>`)**: switching away hides a tab instead of unmounting it, so
  filters, sorting, edit drafts, column widths and scroll position all survive. Returning to a
  cached tab renders instantly and refreshes silently — no skeleton flash.
- **Operation log list**: a connection column up front, a sticky header and a pinned action column
  so columns do not drift when scrolling horizontally. Time / action / detail / connection / result
  can each be sorted (time newest-first by default, text in Chinese collation, result grouped
  OK / FAIL first). Minimum row height 30px, so copy buttons no longer overflow in compact density.
- **PixelHeading animation**: per-character font switching now writes to the DOM directly instead
  of re-rendering the whole component every 50ms.
- **Fixes**: sidebar expand button tooltip and optical centring; the home page compatibility notes
  now mention Memcached.

Earlier (1.0.2 → 1.0.3):

- **Memcached engine module**: fully isolated from Redis (its own pool, manager, IPC channels and
  log fields). The connection list carries an engine badge, the new-connection dialog lets you pick
  an engine, and logs can be filtered by module.
- **Memcached information panel**: four overview cards (service / memory / hits / status), a stats
  tab, keys browsed by slab, and a settings tab including `flush_all`.
- **Project renamed to Keyper**: product name, appId, installer config directory and theme storage
  keys all updated, with migration for the old names (RedisDocter / RedisDesktop).
- **Engine identity and branding**: the connection name row uses an engine glyph, the same glyph
  appears on the engine cards in the new-connection dialog, and the top bar wordmark, home page
  logo hover and CTA gradient all follow the skin.

Earlier (1.0.1 → 1.0.2):

- **Value header becomes a ticket stub with watermark** (75px): a 26px stub on the left carrying the
  type name vertically, a mask biting a semicircular tear out of the right edge, and a 72px
  type-initial watermark pressed onto the right of the face.
- **Connection list becomes tile cards** (one per row): card background, border and radius, a status
  hairline on top, and the pin icon right after the connection name.
- **Exit confirmation becomes a custom dialog**: it lists the instances still connected, disconnects
  them in parallel, then closes the window — no more native OS dialog.
- **Missing UI ported to the right-hand panel**: the list of subscribed Pub/Sub channels (each
  unsubscribable), the slow-log ID column and relative time, and an explanation of the slow-log
  threshold.
- **All buttons become pills** (999px): key memory analysis uses a recessed segmented control, and
  start / clear / stop / subscribe / publish all adopt the `.tool` metrics.
- **Fixes**: operation menus hidden behind table headers (`transform` creating a containing block),
  long content blowing out the List edit dialog width, key names tinted by type colour, and dialog
  text boxes growing with their content.

Cumulative capabilities:

Six-language UI (Simplified Chinese / Traditional Chinese / English / Japanese / Korean / Russian); multi-tab workspace (one tab
per connection, closing a tab disconnects, context menu / overflow scrolling / more-tabs dropdown);
value tabs kept alive (`<Activity>` hides instead of unmounting, preserving state); sortable
operation log with a pinned action column; multi-hop SSH tunnels with keep-alive; six value-area tabs
(Redis info / slow log / key memory analysis / Pub/Sub / monitoring charts / keyspace notifications);
batch TTL and rename; full-database search pushed down to the main process with flat virtual
scrolling; key search history with autocomplete (isolated per connection and database, LRU 30,
persisted to the config file); batch delete from deep tree directories via context menu; string
values editable on double click; paged loading for large keys (500 per page, 20,000 cap);
incremental key-list refresh; virtual scrolling for all six value types; monitoring charts (Redis
and Memcached); Memcached batch delete / TTL / prefix rename; in-app incremental updates
(electron-updater); GitHub Actions CI and release pipeline; batch delete of two or more keys routed
through the value panel; nine skins (including Phosphor / Berry Pop); credential expiry banner; solid line-number
gutter for string values; installer start-menu shortcut page; error log files (renderer and
main-process exceptions written to `logs/errors-yyyymmdd.log` with stack traces and 5-second
de-duplication); connection import/export (JSON, credentials excluded by default) and batch URI
import; batch delete in the connection list (entry appears at three or more); dialog close
discipline (regular dialogs ignore mask clicks); symmetric entry points for all six types; nine-cell
feature tour on the home page; vitest unit tests; TTL countdown, key favourites, value format
decoding, CLI enhancements, Stream administration and the Lua runner.

---

## Renderer state and components

| Path | Responsibility |
| --- | --- |
| `src/store/reactiveStore.ts` | A minimal reactive store (Proxy + version counter), semantically equivalent to Vue's `reactive` |
| `src/store/session.ts` | Per-tab session: race tokens for scan / select / value updates, local CRUD, batch jobs |
| `src/store/global.ts` | Connection management, tabs, snapshot restore |
| `src/store/useRedis.ts` | Context wrapper: a Context inside the tab tree, an active-session proxy outside it |
| `src/hooks/` | Settings, theme, search history, dialog dragging, six value-type editors (`valueEditor/`) |
| `src/components/` | 59 UI components (`.tsx`) + `ui/` primitives + `components.css` |

---

## Internationalization (i18n)

The UI ships with Simplified Chinese, Traditional Chinese, English, Japanese, Korean and Russian, switchable live from the
language menu at the top right of the home page. The choice is persisted to `settings.json` and
restored on the next launch.

| Path | Responsibility |
| --- | --- |
| `lang/en.ts` | English catalogue, **the single source of truth**: semantic key + English text, exports `MsgKey` |
| `lang/zh-CN.ts` / `lang/zh-TW.ts` / `lang/ja.ts` / `lang/ko.ts` / `lang/ru.ts` | Simplified/Traditional Chinese, Japanese, Korean and Russian translations typed as `Record<MsgKey, string>`, so a missing or extra key fails the build |
| `shared/i18n/index.ts` | Language codes, dictionary lookup, `{name}` interpolation, fallback chain; shared by main and renderer |
| `src/i18n/index.ts` | Renderer entry: `useI18n()` (subscribes to language changes) and a module-level `t()` |

Design notes:

- **Semantic keys** (`namespace.camelCase`, e.g. `common.cancel`) describe intent rather than copy,
  so rewriting a string never touches call sites. `MsgKey = keyof typeof en` makes a typo, a missing
  translation or an extra one a compile error;
- runtime fallback is current language → English → key, so nothing ever renders blank;
- `npm run i18n:check` verifies that all six catalogues share the same key set and placeholders,
  that English text contains no leftover Chinese, that every literal `t()` key in the source exists,
  and that no key is unused;
- components call `const { t } = useI18n()` and translate during render; the main process does
  `import { t } from '@shared/i18n'` and follows the setting via `syncMainLocale`;
- module-level constants (theme names, header maps, TTL presets) store a `MsgKey` and call `t(key)`
  at render time;
- persisted operation logs keep Chinese action names (easy to grep, backward compatible) and are
  mapped to a `MsgKey` through `logActionKey` when displayed;
- language names always appear in their own script (「繁體中文」 is not translated in the English UI),
  and `<html lang>` is updated to match.

Adding a language: add a file under `lang/` implementing `Record<MsgKey, string>` → register it in
`LocaleCode` / `LOCALES` / `LOCALE_NAMES` / `LOCALE_HTML_LANG` / `DICTIONARIES` in `shared/i18n` →
run `npm run i18n:check`.

Adding a string: add the semantic key under the right namespace in `lang/en.ts` → add the same key
to zh-CN, zh-TW, ja, ko and ru → call `t('ns.key', { … })` in the source → run `npm run i18n:check`.

---

## Tech stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Main process | Electron 45 + TypeScript 7.0 | Window management, IPC, connection pools, engine registry |
| Renderer | **React 19 + Vite 6** | UI and interaction; state layer under `src/store/` |
| Compile-time optimization | **React Compiler 1.0** | Build-time automatic memoization, `target: 19` uses React's built-in runtime |
| Transport | contextBridge + ipcRenderer.invoke | Context isolation; the renderer never touches Node |
| Redis client | ioredis 5 | TLS / ACL / paged SCAN |
| In-app updates | electron-updater 6 | Blockmap differential downloads, background progress, install timing choices |
| CI / releases | GitHub Actions | Full checks on push / PR; tagged builds for Windows published to Releases |
| Packaging | electron-builder 26 | Windows NSIS / macOS DMG / Linux AppImage + deb; only three UI locales bundled |

---

## Project structure

```
Keyper/
├── electron/                        # Main process
│   ├── main.ts                      # App entry: windows, single instance, lifecycle
│   ├── preload.ts                   # Preload: exposes window.redisApi via contextBridge
│   ├── ipc/index.ts                 # IPC channel registration and uniform error wrapping
│   └── services/
│       ├── engines/                 # Engine modules (isolated from each other)
│       │   ├── registry.ts          # Engine registry: adapter registration and lookup
│       │   └── memcached/           # Memcached: client / manager / pool
│       ├── connection-manager.ts    # Redis connection pool + every Redis command
│       ├── ssh-tunnel.ts            # SSH tunnel (local port forwarding)
│       ├── connection-store.ts      # Connection config persistence
│       ├── connection-transfer.ts   # Import/export file IO and one-time preview tokens
│       ├── credential-crypto.ts     # Credential encryption (safeStorage + fallback)
│       ├── settings-store.ts        # App settings persistence (settings.json)
│       ├── search-history-store.ts  # Key search history (LRU 30, per connection and db)
│       ├── log-service.ts           # Manual operation log (daily shards, expiry cleanup)
│       ├── update-service.ts        # Update checks (release-page fallback)
│       ├── auto-update.ts           # In-app updates (electron-updater differential download / install)
│       ├── config-path.ts           # Portable directory resolution and fallback
│       └── close-signal.ts          # Disconnect-before-exit signal
├── .github/workflows/               # CI and release pipelines
│   ├── ci.yml                       # push / PR: i18n, typecheck, tests, build
│   └── release.yml                  # tag / manual: build NSIS and publish a Release
├── lang/                            # Six dictionaries (semantic keys)
│   ├── en.ts                        # English (single source of truth, exports MsgKey)
│   ├── zh-CN.ts                     # Simplified (Record<MsgKey, string>)
│   ├── zh-TW.ts                     # Traditional (Record<MsgKey, string>)
│   ├── ja.ts                        # Japanese (Record<MsgKey, string>)
│   ├── ko.ts                        # Korean (Record<MsgKey, string>)
│   └── ru.ts                        # Russian (Record<MsgKey, string>)
├── shared/                          # Type contracts shared by main and renderer
│   ├── types.ts                     # Data models
│   ├── api.ts                       # Interfaces + IPC channel constants
│   ├── connection-transfer.ts       # Pure import/export logic: allowlist export / parsing / merge policy
│   ├── keyspace.ts                  # Key namespace parsing (separators / prefixes)
│   ├── i18n/index.ts                # Translation core: language codes, lookup, interpolation
│   └── version.ts                   # Version parsing and comparison
├── src/                             # Renderer
│   ├── main.tsx                     # Mount entry
│   ├── App.tsx                      # Overall layout (top bar / three columns / CLI)
│   ├── api/                         # Data layer: IPC in Electron, mock fallback in the browser
│   ├── store/                       # defineStore + session / global / subscriptions
│   ├── hooks/                       # Settings, theme, search history, dialog drag, value editors
│   ├── components/                  # 55 UI components + ui/ primitives
│   ├── services/                    # Settings, theme, error reporting
│   ├── utils/                       # Key tree, capability detection, formatting, clipboard
│   ├── styles/                      # main.css (design tokens) + components.css
│   └── preview/                     # Browser-only preview pages
├── tests/unit/                      # vitest unit tests (35 specs)
├── build/                           # Icons and NSIS customization scripts
├── scripts/                         # Development probes and screenshot scripts
├── vite.config.ts                   # Renderer + main process builds
├── vitest.config.ts                 # Unit test configuration
└── electron-builder.yml             # Packaging configuration
```

---

## Common commands

```bash
npm install          # Install dependencies (a mirror helps on mainland networks, see below)
npm run dev          # Dev mode: Vite + Electron with hot reload
npm run dev:web      # Browser-only renderer debugging: Vite only, no Electron build or launch
npm run preview      # Preview the built output (http://127.0.0.1:4173)
npm run preview:title # Preview the animated title page in a browser
npm run preview:tooltip # Preview the connection hover panel in a browser
npm run typecheck    # Type checking (main process + renderer)
npm run test         # vitest unit tests (tests/unit, 35 specs / 400 cases)
npm run i18n:check   # Validate all six dictionaries: key sets, placeholders, source references
npm run build        # Type check + build into dist/ and dist-electron/
npm run csp:check    # Verify the CSP meta in the build output matches its inline-script hashes
npm run style:check  # Source-level guard for lift shadows / pill whitelist / layer order (CI, no browser)
npm run test:e2e     # 23 CDP/DOM smoke assertions: boot / connections / six value types / tab isolation / delete confirm / themes and new skins (no screenshots)
npm run dist         # Package for the current platform
npm run dist:win     # Build the Windows installer
npm run dist:win:alt # Build Windows into release/<version>-final (keeps the previous output)
npm run dist:win:publish # Build and publish to GitHub Releases (needs GH_TOKEN; version must match the tag)
```

Build output lands in `release/<version>/` as `Keyper-1.1.3-win-x64.exe`; the same folder also
contains `latest.yml`, `*.blockmap` (differential-update block index) and, inside the install
directory, `app-update.yml` (the update feed configuration).

Downloading the Electron binary is slow on mainland networks, so set a mirror first:

```bash
npm config set registry https://registry.npmmirror.com
# Electron binary mirror (the project already configures build-time mirrors in electron-builder.yml)
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/   # Windows
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ # macOS / Linux
```

### Packaging toolchain mirror

When wrapping the NSIS installer, `electron-builder` also downloads `nsis`, `nsis-resources`,
`winCodeSign` and friends. These come from **GitHub Releases** by default, which frequently times
out on mainland networks, surfacing as `ERR_ELECTRON_BUILDER_CANNOT_EXECUTE` and leaving an **empty
directory** under `%LOCALAPPDATA%\electron-builder\Cache\nsis\`.

This is a **different** concern from `electronDownload.mirror` (the Electron runtime binary), and
`electron-builder.yml` has **no** setting for it — only an environment variable works. The project
already declares it in the `config` field of `package.json`, so `npm run` injects it automatically:

```json
"config": {
  "electron_builder_binaries_mirror": "https://npmmirror.com/mirrors/electron-builder-binaries/"
}
```

### Verifying the packaged build

In a terminal where `ELECTRON_RUN_AS_NODE=1` is set (some Electron-integrated environments do this),
the packaged exe runs in plain Node mode without creating a window — it looks like "starts and exits
with no error", and `exe --version` prints the Node version rather than the Electron one. Clear both
variables before testing:

```bash
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./Keyper.exe
```

To diagnose startup problems, enable the main-process diagnostic log:

```bash
KEYPER_DEBUG_LOG=/tmp/rd.log ./Keyper.exe
# The log records: module loaded → requestSingleInstanceLock result → app ready → window created
```

---

## CI and automatic updates

| Workflow | Trigger | Content |
| --- | --- | --- |
| `.github/workflows/ci.yml` | push (any branch) / PR to the default branch | `npm ci` → `i18n:check` → `typecheck` → `vitest` → `vite build` → `csp-hash` / `csp:check` → `style:check` → `test:e2e` (6 CDP smoke checks, no screenshots) |
| `.github/workflows/release.yml` | `v*` tag / manual run | Verifies the tag matches `package.json` → exports `release-notes.md` from the tag annotation (one copy at the root, one in `build/`; a manual run reads the same annotation for `v<version>`) → keeps the tag's Release with the most assets (clearing the draft flag first) and deletes the rest, creating one only when none exists → builds NSIS on Windows while electron-builder appends the installer, blockmap and `latest.yml` → probes the three download URLs with retries and re-checks the Release count; a tag publishes, a manual run only builds unless `publish` is ticked |

### In-app updates

The packaged build uses electron-updater behind the home page update entry and the bottom-bar
status popover: it reads `latest.yml` from GitHub Releases and can download and install a new
version directly. Downloads are differential via blockmap — only blocks that differ from the local
installer are transferred — and show percent, transferred / total and speed. When auto-check is
enabled, it runs in the background about 3 seconds after launch, re-checks every 24 hours after
success and backs off from 15 minutes on failure. A discovered update only lights the home badge
and the bottom-bar entry. It can be skipped per version or snoozed for 30 minutes, 2 hours or
9 a.m. the next day. Hiding the popover does not stop the download; click the status at the right
of the CLI bar to reopen it. A completed download defaults to manual confirmation, and only
explicitly choosing "install on exit" and confirming schedules installation when this run closes
normally; timed reminders never trigger a restart. Before installing it checks value editing,
bulk tasks and CLI commands, lists active connections, and verifies the actual version on the next
launch.

- The feed is configured in the `publish` field of `electron-builder.yml`, and `app-update.yml` ships
  with the installer; the `KEYPER_UPDATE_URL` environment variable can point at an internal / mirror
  generic feed (a directory with `latest.yml` and the installer) and overrides that configuration.
- Dev and unpackaged builds have no `app-update.yml`, so the in-app updater is skipped and the panel
  falls back to the release-page check (it only reports the new version and opens the download page).
- Publish by pushing a `v*` tag that matches the version and letting CI create the Release. To ship
  the same version again, run the Release workflow manually with `publish` ticked (see the note about
  deleting tags below). `npm run dist:win:publish` (needs `GH_TOKEN`) is a last-resort escape hatch —
  run locally it still races and can leave duplicate Releases behind.
- Release notes are authored exactly once, in the annotated tag body (`git tag -a`). The Release
  workflow exports that text into two identical `release-notes.md` files, because electron-builder
  resolves the two readers against different base directories: the copy at the project root becomes
  the GitHub Release body (`PublishManager.resolveReleaseBody` always reads the root), and the copy in
  `build/` is embedded as `releaseNotes` in `latest.yml` (the default resource name is only searched
  under `buildResources`) — that is what the in-app "Check for updates" panel shows. Both are CI
  artifacts and stay out of git. To ship notes with a local build, generate the root copy from the
  tag annotation with the same logic the workflow uses, then copy it into `build/`:

  ```bash
  # by convention the first line of the annotated tag body is the tag name; the command
  # substitution also drops trailing blank lines, matching exactly what CI gets from gh api
  notes=$(git for-each-ref refs/tags/v<version> --format='%(contents)' \
    | tail -n +2 | awk '{ if (NF > 0) p = 1; if (p) print }')
  printf '%s\n' "$notes" > release-notes.md
  cp release-notes.md build/release-notes.md
  ```

  Regenerate both for every release, so an old changelog never rides into a new package.
- The incremental metadata (`latest.yml` and `*.blockmap`) must be uploaded together with the
  installer, otherwise clients can only download the full package.
- **One tag may own exactly one Release**: electron-builder creates a publisher per artifact
  (installer, blockmap, `latest.yml`) and each one concurrently runs "look up the Release, create it
  if missing", which ends up with two Releases on the same tag. GitHub's
  `releases/download/<tag>/<file>` route then resolves to the lower Release id, so the `latest.yml`
  and installer parked in the other Release return 404 and the app simply cannot see the update
  (that is what happened to the first pushes of 1.0.10 and 1.0.11). The Release workflow therefore
  keeps the tag's Release with the most assets, deletes the rest, and lets electron-builder — with
  `EP_GH_IGNORE_TIME` — only append assets to the one that stayed; the three download URLs are then
  probed with retries, because the route can lag a freshly uploaded asset. Local
  `dist:win:publish` still races, so publishing belongs to CI.
- **Never move a tag once it is pushed**: deleting it, force-pushing it or pointing it at another
  commit all count as "tag deleted". GitHub does not remove the Release bound to that tag — it
  **downgrades it to a draft**. Drafts are invisible to unauthenticated requests and their
  `releases/download/<tag>/<file>` route always returns 404, so clients stop seeing the update,
  while CI requests carrying `GITHUB_TOKEN` still see the Release and upload into it — which is why
  every run looked green up to "Build and publish" and only the final download check failed
  (1.0.11 hit this twice: delete-and-re-push at 12:54, force-move at 13:14). Prepare now clears the
  draft flag before electron-builder appends assets. To heal a draft whose assets are already there,
  the cheapest fix is **Publish draft release** on the Release page — no rebuild needed. To run the
  pipeline again, trigger the Release workflow manually with `publish` ticked: a manual run reads the
  workflow from the default branch, so it carries the fix, whereas **Re-run failed jobs** replays the
  workflow as it existed at the triggering commit and stays blind to it. Either way the tag is left
  alone and the release notes still come from the tag annotation.

---

## Installer (NSIS customization)

The installer is customized by the NSIS scripts under `build/`. `installer.nsh` is the single entry
point (`nsis.include` in `electron-builder.yml`); it `!include`s the others:

| File | Responsibility |
| --- | --- |
| `installer.nsh` | Aggregating entry: mounts hooks, writes and cleans PATH, includes the files below |
| `installer-env.nsh` | Environment detection: Windows build / architecture / disk / directory write probe |
| `installer-prep.nsh` | Install "Prepare" page and progress page: environment cards, install location, shortcut and PATH checkboxes (loads the Vermilion Mark plug-in) |
| `installer-finish.nsh` | Install "Finish" page: version, directory, shortcuts, PATH, configuration summary |
| `KeyperSkin.cpp` / `compile-skin.cjs` | 32-bit Unicode NSIS plug-in and its build script (MSVC x86, falling back to Zig), painting the Vermilion Mark window and controls |
| `installer-uninstall.nsh` | Uninstall "Options" page (keep / delete config) and uninstall "Finish" page |
| `installer-theme.nsh` | Shared drawing macros: palette, cards, text, region-clipped dots, native buttons |
| `installer-resize.nsh` | Runtime window growth and shrinkage back to the template (see "Window size") |
| `installer-upgrade.nsh` | Existing-install detection: upgrade mode reuses the original directory and keeps user data |
| `installer-config.nsh` | Preserving and cleaning user config (uninstall moves `config/` away by default) |
| `icon.ico` / `installerHeader.bmp` | Application icon and wizard header artwork (both committed) |

### The three-step wizard

Install and uninstall both run "Prepare / Options → Progress → Finish", with a step bar pinned at
the top of every page.

| Scenario | Pages | Notes |
| --- | --- | --- |
| Fresh install | Prepare → Installing → Finish | directory is editable (native folder picker); desktop and Start Menu shortcuts are ticked by default, "add to user PATH" is not |
| Upgrade / reinstall | Prepare (directory locked) → Installing → Finish | reuses the original directory and automatically reattaches `<parent of install dir>\Keyper-config` |
| Uninstall | Options → Uninstalling → Finish | configuration is kept by default and only removed when deletion is explicitly ticked; Back and Cancel are disabled |
| `/S` silent | skips every custom page | the old uninstaller invoked by the upgrade always keeps the configuration; any `MessageBox` in the uninstall flow needs `/SD` or `ExecWait` hangs |

### What the environment check actually does

This is an Electron app: the runtime (Node / Chromium / V8) ships inside the package, and both
ioredis and ssh2 are bundled libraries. The main process **never invokes an external program**. So
the traditional "check VC++ / .NET / Node.js" page would be pure theatre — extra clicks, zero
protection.

What it checks instead are the conditions that make "installed but won't start" happen. The results
are drawn directly on the Prepare page's environment cards (at that point `$INSTDIR` is final, so
the disk and permission probes are meaningful):

| Check | Rule | On failure |
| --- | --- | --- |
| Windows version | Build ≥ 17763 (Win10 1809) | Card turns red; continuing requires ticking "I understand the risks above and want to continue" |
| Architecture | x64 required | **Hard stop** |
| Disk space | ≥ 600 MB | Card turns red; ticking the confirmation is required to continue |
| Install directory | Write a probe file and verify | Card turns red; ticking the confirmation is required to continue |

Leaving the Prepare page also validates the install location: it must be a full drive-letter or UNC
path, a trailing separator is trimmed, and picking only a parent directory (`C:\Apps`) appends the
application subdirectory automatically (`C:\Apps\Keyper`).

### Window size

The Windows installer uses the "Vermilion Mark" skin: an 840×494 borderless canvas that
`KeyperSkin.cpp` scales to the DPI and work area while painting the artwork and custom title bar;
native buttons, checkboxes and the path field are still created by NSIS so keyboard and
accessibility behaviour remain intact. Closing the window (including Alt+F4) during installation
asks for confirmation before aborting. The finish page is `customFinishPage`, not `MUI_PAGE_FINISH`,
so `customInit` (`.onInit`) must call `SetAutoClose true` explicitly; otherwise the installer stops at
100% on the progress page.

The uninstaller keeps the template layout and is enlarged by `installer-resize.nsh`: the NSIS
template pins the inner page at 300×140 DLU (450×210 px at 96 dpi), and MUI2 only takes the handle
to colour it — it never re-lays out the controls. `installer-resize.nsh` grows the canvas at runtime
to 400×210 DLU (600×315 px) and re-lays out the header, the rule, the footer, the three buttons and
the in-page controls with it. Two hard constraints:

1. Every mutation must be issued from the **UI thread**. The uninstall section runs on the section
   thread, where `SetWindowPos` / `SetWindowText` queue until the whole section finishes, so the
   uninstall progress page instead shrinks back to the template size before the section and grows
   again on the finish page; the install progress page does get a SHOW callback and grows directly.
2. The template progress page (instfiles) keeps its controls in a `#32770` child dialog under
   `$HWNDPARENT`. The discriminator is "that dialog contains a `msctls_progress32` child" — not
   visibility, and not control IDs, because nsDialogs self-drawn controls are numbered from 1000 too.

### PATH environment variable

The directory is written to the **current user's** PATH (`HKCU\Environment`) only when the Prepare
page checkbox is ticked — it is off by default — and is removed on uninstall:

- `WriteRegExpandStr` keeps the value `REG_EXPAND_SZ`, so `%USERPROFILE%`-style variables are not
  frozen into absolute paths
- idempotent: reinstalling does not create duplicate entries (verified)
- uninstall compares by semicolon boundaries, so `Keyper2` is never mistaken for `Keyper`
- when the directory was already on PATH before an upgrade it is recorded as `RdPathWasPresent`, so
  the reinstall never drops the entry even if the checkbox is not ticked again

### Pitfalls (read before editing)

1. **`installer.nsh` is compiled twice** (once for the installer, once for the uninstaller). Any
   `Var` / `Function` used only by the installer must sit inside `!ifndef BUILD_UNINSTALLER`, and
   `un.`-prefixed functions inside `!ifdef BUILD_UNINSTALLER`. Otherwise you get
   `warning 6010 / 6001 / 6020`, and electron-builder **treats NSIS warnings as errors** — packaging
   fails with nothing but a single `Error output:` line.
2. **Every `build/*.nsh` carries a UTF-8 BOM.** The local makensis is the 3.04 ANSI build; without
   the BOM it reads Chinese comments and copy through the local codepage and produces mojibake.
3. **The custom page slots are fixed**: the install side uses `customPageAfterChangeDir` (the
   environment-check / Prepare page) and `customFinishPage` (the finish page), the uninstall side
   uses `customUnWelcomePage` (the options page) and `customUninstallPage`. The latter expands
   **after** the template's `MUI_UNPAGE_INSTFILES` and **before** `MUI_UNPAGE_FINISH`, which is what
   lets it hang a `PRE` + `Abort` on the template finish page to skip it.
   `MUI_PAGE_CUSTOMFUNCTION_SHOW` is one-shot: the MUI2 page macros `Call` it and then `!undef` it,
   so it has to be defined before the target page macro expands. On the uninstall side the
   "install/uninstall for whom" page that immediately precedes the progress page
   (`PAGE_INSTALL_MODE` in `multiUserUi.nsh`) swallows it first, so the uninstall progress page gets
   no SHOW hook while the install progress page does (`RdInstFilesShow`).
4. Adding your own `!include "StrContains.nsh"` outside `-D` triggers an unreferenced-symbol warning;
   build the PATH duplicate check with semicolon-boundary concatenation instead.
5. Step dots and badges are rounded by **clipping the window region** (a solid STATIC plus a text
   glyph). Do not go back to pre-rendered BMPs with a filled background pretending to be transparent
   — GDI bitmaps have no alpha channel, so a different skin or DPI exposes the colour blocks.

### Icon

Both the window icon and the installer icons read `build/icon.ico` (`win.icon` / `installerIcon` /
`uninstallerIcon` / `installerHeaderIcon` in `electron-builder.yml`). The file is committed and has
no generator script; to replace it, supply a 256×256 PNG and convert it to a multi-size ICO.

The mark is a solid red rounded square with a white K (the key's bit): brand red `#CE3F33`, no
gradient, no highlight. The K is drawn with vector strokes rather than a font — a font glyph's ink
is only about 66% of the em size, so at 16×16 the white pixels vanish and the taskbar shows a plain
red square. The geometry matches the 128×128 coordinate system in `src/components/BrandMark.tsx`.

---

## UI preview

| Approach | Command | What you see | When to use it |
| --- | --- | --- | --- |
| Real components in a browser | `npm run dev:web` → open `http://127.0.0.1:5173` | Actual React components with hot reload; data comes from `src/api/mock.ts` | Day-to-day UI work without waiting for an Electron window; the screenshots below are generated this way |
| Built output preview | `npm run build && npm run preview` | The production bundle served statically at `http://127.0.0.1:4173` | Verifying the packaging result |
| Full application | `npm run dev` | A real Electron window with IPC and ioredis end to end | Verifying connections, commands, log files, settings persistence and other real behaviour |

> In browser mode there is no main process: settings and logs come from demo data in
> `src/api/mock.ts`. Use `npm run dev` to verify their real behaviour (logs written to `logs/` in the
> config directory, persisted settings).
>
> **Previewing field-level TTL**: the demo data contains four connections. "**新版演示 (7.4+)**"
> (`127.0.0.1:6381`) emulates Redis 7.4.4 — connect to it to see the hash TTL column and its edit
> entry point. The other three are 7.2.4, where the TTL column is hidden and the status bar explains
> why. For lower-version connections the mock returns `null` from `hashFieldTtls`, matching the
> `unknown command` behaviour of a real server.
>
> **There is only one implementation of the UI, in `src/`.**
> An earlier hand-written static prototype (`preview/index.html`, plain HTML/JS) was removed: it
> meant maintaining two implementations, and they had already drifted — a dialog could not be closed
> in the static page because its `display:flex` overrode the `hidden` attribute.

### Screenshots

> The screenshots below come from the `npm run dev:web` browser preview. All data is demo
> configuration from `src/api/mock.ts` — no real addresses, accounts or business key names.

#### Home page

<p>
  <img src="docs/screenshots/home-dark.png" width="49%" alt="Home · dark" />
  <img src="docs/screenshots/home-light.png" width="49%" alt="Home · light" />
</p>
<p>
  <img src="docs/screenshots/home-berry.png" width="49%" alt="Home · Berry" />
  <img src="docs/screenshots/home-sakura.png" width="49%" alt="Home · Sakura" />
</p>

#### Key browser · skin palettes

There are currently 18 themes and skins (6 light/dark base palettes + 12 non-solid artistic skins).
Same data, same layout — only `data-theme` changes. Colours are driven by CSS variables and the
components know nothing about themes, so a new skin is just another set of variables. The gallery
below is an archived look at the earlier nine-palette lineup.

| Dark | Light | Ocean |
| :---: | :---: | :---: |
| ![](docs/screenshots/key-browser-dark.png) | ![](docs/screenshots/key-browser-light.png) | ![](docs/screenshots/key-browser-ocean.png) |

| Solarized | Phosphor | Sakura |
| :---: | :---: | :---: |
| ![](docs/screenshots/key-browser-solarized.png) | ![](docs/screenshots/key-browser-phosphor.png) | ![](docs/screenshots/key-browser-sakura.png) |

| Mint | Mist | Berry |
| :---: | :---: | :---: |
| ![](docs/screenshots/key-browser-mint.png) | ![](docs/screenshots/key-browser-mist.png) | ![](docs/screenshots/key-browser-berry.png) |

#### Tree view and value viewing

The tree is built level by level on the key separator, and directory nodes show how many keys their
subtree holds. On the right, each type gets its own viewer — hash as a field table (with a
field-level TTL column), zset as a member + score table.

<p>
  <img src="docs/screenshots/key-browser-dark.png" width="49%" alt="Tree view · dark" />
  <img src="docs/screenshots/key-browser-light.png" width="49%" alt="Tree view · light" />
</p>

<p>
  <img src="docs/screenshots/key-value-string.png" width="49%" alt="string value" />
  <img src="docs/screenshots/key-value-hash.png" width="49%" alt="hash value" />
</p>

<p>
  <img src="docs/screenshots/key-value-zset.png" width="49%" alt="zset value" />
  <img src="docs/screenshots/key-value-hash-light.png" width="49%" alt="hash value · light" />
</p>
<p>
  <img src="docs/screenshots/key-value-string-light.png" width="49%" alt="string value · light" />
</p>

The value header is a **masthead**: a 9px uppercase eyebrow in that type's badge colour, an 18px key
name with TTL / encoding / size right-aligned on the same line, and the ⋮ action menu anchored at the
top right. Moving the type out of a leading badge gives the key name the whole row — about 40px more
for long keys.

#### Server information panel

Six tabs at the top right: **Redis info** (nine sections — Server / Clients / Memory / Persistence /
Stats / Replication / CPU / Cluster / Keyspace, each collapsible), **slow log**, **key memory
analysis** (aggregated by prefix, scanning up to 10,000 keys and keeping the 200 largest prefixes),
**Pub/Sub subscriptions** (solid chips for channels, dashed chips for patterns, click × to
unsubscribe one), **monitoring** (six metric charts sampled every 2 seconds) and **keyspace
notifications** (flag toggles plus an event stream). Memcached has three tabs — stats / settings /
monitoring — with monitoring sharing the Redis sampling and drawing skeleton.

<p>
  <img src="docs/screenshots/overview-info.png" width="49%" alt="Redis info · dark" />
  <img src="docs/screenshots/overview-info-light.png" width="49%" alt="Redis info · light" />
</p>

<p>
  <img src="docs/screenshots/overview-slowlog.png" width="49%" alt="Slow log" />
  <img src="docs/screenshots/overview-memory.png" width="49%" alt="Key memory analysis" />
</p>

<p>
  <img src="docs/screenshots/overview-pubsub.png" width="49%" alt="Pub/Sub subscriptions" />
</p>

#### Search, CLI and operation log

Full-database search pushes `SCAN` down to the main process, streaming progress as it goes and
cancellable at any time. The CLI keeps one tab per connection and echoes results inline. The
operation log records manual actions only and can be filtered by date or connection.

<p>
  <img src="docs/screenshots/search-result.png" width="49%" alt="Full-database search" />
  <img src="docs/screenshots/cli-console.png" width="49%" alt="CLI console" />
</p>

<p>
  <img src="docs/screenshots/operation-log.png" width="49%" alt="Operation log" />
  <img src="docs/screenshots/dialog-connection.png" width="49%" alt="New connection" />
</p>

#### Toolbox and WebSocket debugger

v1.2.5 ships 31 built-in tools (7 format, 8 convert, 6 crypto, 10 dev), opened from the top-bar panel
as independent tabs with search, category filters and drag or keyboard reordering that persists.
Tool pages share a unified toolbar, export, draft/recent history and cross-tool "Send to…" handoff
plus text drag-and-drop. The WebSocket debugger adds real and demo sessions, heartbeat,
exponential-backoff auto-reconnect, 9 message templates, send history, search highlighting,
pause-and-buffer reception and log export. Encoding, MD5, Text Compare, JSON Compare, Cron, QR Code,
YAML/JSON, Data Masking, TTL and Batch Text all adapt to dark/light and every one of the 18 themes.

<p>
  <img src="docs/screenshots/toolbox-dark.png" width="49%" alt="Toolbox panel · dark" />
  <img src="docs/screenshots/toolbox-light.png" width="49%" alt="Toolbox panel · light" />
</p>

<p>
  <img src="docs/screenshots/tool-json.png" width="49%" alt="JSON viewer" />
  <img src="docs/screenshots/tool-websocket.png" width="49%" alt="WebSocket debugger" />
</p>

<p>
  <img src="docs/screenshots/tool-password.png" width="49%" alt="Password generator" />
  <img src="docs/screenshots/favorites-menu.png" width="49%" alt="Favourites context menu" />
</p>

#### Memcached

Memcached is fully isolated from Redis: full key browsing walks `lru_crawler metadump`, older
servers fall back to `stats cachedump` labelled as possibly incomplete, and the key pane supports
bulk selection, TTL, rename and delete.

<p>
  <img src="docs/screenshots/memcached-browser.png" width="65%" alt="Memcached key browser" />
</p>

#### New connection

Built on Cult UI's shadcn primitives (Dialog / Input / Label / Switch / Select / Button) with
semantic colour tokens that follow all 18 themes and skins. Supports SSH tunnels and multi-hop jump hosts.

<p>
  <img src="docs/screenshots/dialog-connection.png" width="49%" alt="New connection · dark" />
  <img src="docs/screenshots/dialog-connection-light.png" width="49%" alt="New connection · light" />
</p>

---

## What's implemented

**Six feature extensions (v1.1.0)**

- **TTL countdown**: the key list and value pane refresh remaining lifetime every second, then
  re-check with the server at zero and clear the expired presentation
- **Key favourites**: one favourites area shared by tree and flat views, with per-row removal and
  a footer that summarises saved keys and filter hits
- **Value format decoding**: automatic detection of JSON / JWT / Base64 / PHP / gzip / zlib /
  images / hex / MessagePack, reported in the status bar with a switch between raw and decoded
  output
- **CLI enhancements**: a 370-command catalogue with completion, per-connection history, a
  completion panel that opens while typing, and copy / clear for output
- **Stream administration**: consumer-group and consumer detail, PEL inspection with `XACK` /
  `XCLAIM`, single-entry `XDEL` and `XTRIM`, with unsupported controls hidden on older versions
- **Lua runner**: a global script library (named saves, single / bulk delete), KEYS / ARGS, an
  `EVAL_RO` read-only switch and `SCRIPT KILL`; each script is stored as `scripts/*.lua` next to
  the executable (falling back to the config directory when that location is read-only), and the
  legacy `lua-scripts.json` is migrated automatically on first launch

**Core path**

- Window lifecycle, single-instance lock, separate dev and production load paths
- Connection config CRUD with local persistence; **passwords are encrypted with Electron `safeStorage`
  before hitting disk**
- Connection pool management: connect / disconnect / test / release everything
- Server information: version, mode, total keys, clients, memory, hit rate, OPS
- Key browsing: paged `SCAN` + pattern matching + client-side filtering + multi-DB switching
- Value viewing: read-only rendering for six types — string / hash / list / set / zset / stream.
  **JSON beautification is offered for `string` only** — only a block of text can meaningfully be
  re-indented; hash / list / set are already structured, and indenting each item makes rows uneven
  and lowers information density, so it is not offered; zset's member/score and stream's fixed shape
  leave nothing to beautify either.
  Container types support search: hash **matches on field only**; list/set/zset/stream filter by
  content (string is a single value, so no search).
- **string value toolbar**: sits above the value area (clearly separated from the key-level ⋮ menu at
  the top right). Six actions share one segmented control — edit, copy, JSON beautify, word wrap,
  export, refresh; JSON beautify and word wrap are view toggles that stay on by default, so they read
  as raised blocks and separate at a glance from the action buttons. With word wrap off, long lines
  scroll horizontally, which helps when comparing long strings; export goes through the main-process
  save dialog; character and line counts sit on the right.
- **hash value table**: the first column is a fixed-width (40px) **row-number column** that does not
  stretch or sort; numbers are re-issued in display order (after sorting it still reads 1, 2, 3…,
  meaning "the nth row"). field / value both sort on header click; the footer summarises field count,
  total bytes and the largest field.
- **hash value toolbar**: copy (all fields as JSON), export (JSON file), refresh; the **search box is
  pinned to the far right** and **matches fields only** (values are often long, and including them
  makes results hard to read); the right side shows "hits / total fields".
- **hash row actions**: each row ends with copy (field name + value) / edit / delete icon buttons
  (with tooltips), semi-transparent by default and clearly visible only on row hover, so they do not
  interfere with reading.
  "Edit" opens a dedicated dialog that can change field and value together; a rename is HDEL old +
  HSET new, and the dialog says so. Delete goes through `HDEL` (a new `redis:delHashField` IPC) with
  a second confirmation; deleting the last field makes Redis remove the key itself, which the copy
  explains.
- **hash row context menu (copy only, two groups)**:
  "Field" — copy name / copy value / copy name and value;
  "Other formats" — copy as an HSET command (paste into redis-cli to reproduce), copy as a JSON
  key-value pair.
  The field name is shown at the top so the target is unambiguous; the menu flips against the
  viewport to avoid overflow and closes on Esc / blank click / window resize.
- **Search box icons**: value-area search (hash field search, container element search) and the key
  list's "filter current results" share one structure — icon + input + clear button: the magnifier
  sits on the left, icon and border turn accent-coloured on focus, and a round clear button appears
  on the right when there is content. **The "match pattern" input next to the db selector has no
  icon** — it is a path-style pattern input, not a search.
- **list value UI**: reuses the hash table shape but **drops the field and TTL columns** (a list has
  no fields) — just row number / value / actions, with the number column fixed at 40px and not
  sortable. The value column sorts on header click, and elements can be searched and single rows
  selected (same structure as hash).
  Toolbar: copy all (joined by line), export as text, append to end, refresh, auto-refresh toggle,
  search; the footer summarises element count / matches / total bytes / longest element index /
  selection.
- **list row actions**: the context menu has only two groups — "Copy" (**copy field value** / LSET
  command / JSON) and "Position" (insert before this item, insert after this item);
  edit and delete moved to **inline icon buttons** (copy / edit / delete), and double-clicking a row
  also edits it. Edit and insert **share `EditListElementDialog.tsx`** (distinguished by `mode`) with
  an identical shape: a key preview bar on top (list type badge + full key name + `#pos/total` or
  `insert point #N`) and a **status bar** at the bottom (characters / lines / bytes; **edit mode** adds
  a change delta and disables Save when nothing changed; **insert mode** shows `N items after insert`,
  or `will append as item N` when appending). JSON content additionally shows "valid JSON" or "invalid
  JSON".
- **Delete confirmation dialog (structured)**: `ConfirmRequest` in `ConfirmDialog` supports
  `details` (key-value rows: grey label, highlighted value, monospace for data),
  `preview` (the content to be deleted in its own block, accent bar on the left, monospace, marked
  "truncated" when long) and
  `warning` (risk note, red background with a circular exclamation icon). All three are optional and
  compatible with the original `message`.
  **list delete** shows key name / position / size plus a preview of the content; **hash field delete**
  adds `field count N → N-1` and warns when it is the last one ("the whole key will be removed too").
  This separates metadata from content, so a wall of same-coloured text never hides the point.
- **set value UI**: table shape (row number / member / actions). **Row numbers stay, sorting and
  insertion are gone** — a set is unordered, so sorting would make "the nth item" jump around and
  insertion has no position to speak of; both would mislead. Numbers are a row count only (both the
  header tooltip and the footer say "does not imply storage order").
  Toolbar: copy all, export, **add member** (replacing list's "append"), refresh, auto-refresh
  toggle, search; the footer summarises member count / matches / total bytes / longest member.
  The context menu keeps only "Copy" (member content / SADD command / JSON) — an unordered set has no
  "position" group.
- **set member actions**: adds `redis:setSetMember` / `delSetMember` / `addSetMember`.
  **Editing a member means SREM old + SADD new** (the member is its own identity), done in a pipeline
  so both steps travel together. If the new member already existed, the UI says so plainly
  ("old member removed — X already existed") instead of letting the user think the edit failed.
  SADD is idempotent, so re-adding reports "already exists, not added again".
  The edit dialog reuses `EditListElementDialog`, adapted to unordered semantics through `item-label`
  / `key-type` / `show-position` (it says "member" and hides position).
- **zset value UI**: table shape (row number / member / score / actions).
  **Sorted by score descending by default** (the ZREVRANGE leaderboard view); clicking the score
  header toggles direction — order is the point of a zset (it is a collection ordered by score).
  The score column is **right-aligned** for easy comparison and tinted with the zset theme colour; the
  number column is the current rank.
  Toolbar: copy all, export, **add member**, refresh, auto-refresh, search; the footer summarises
  member count / matches / total bytes / **score range** (expressing the ordered semantics).
- **zset members are addressed by name, not index**: a zset reorders as scores change, so an index can
  shift at any moment; the member name is the stable identity — edit and delete both locate by member.
- **zset member actions**: adds `redis:setZsetMember` / `delZsetMember` / `addZsetMember`.
  **Changing the score** goes through ZADD update semantics (an existing member is updated);
  **renaming a member** goes through ZREM + ZADD (same pipeline round trip), and if the new name
  already exists the UI says "score updated" honestly.
  A score must be a finite number (Redis' native error is unfriendly, so it is validated first).
  The dedicated `EditZsetMemberDialog.tsx` takes member and score, shows the parsed score and member
  byte size live in the footer, and blocks submission with a red mark when the score is invalid.
- **stream value UI**: table shape (row number / entry ID / fields / actions), **read-only**.
  A stream is an append-only message log — editing past entries breaks consumer-position semantics and
  deleting entries punches holes in consumption, so only copy-style actions are offered: no add, edit
  or delete entry point.
  The number and action columns are fixed and **no column-resize handle is provided** (a read-only
  type needs no width tuning).
- **The "read-only" tag in the table footer**: all five table-shaped types (hash / list / set / zset /
  stream) show a "read-only" tag at the far right of the footer, opposite the operation hint on the
  left (`.row-tip` became `flex` with `.tip-text { flex: 1 }`).
  It means **the table itself is a read-only view**; changes go through the context menu or a row
  double-click (the tooltip says exactly that). For stream, being an append-only log, the tooltip adds
  its own note. string is not a table, so it shows no tag.
  The old "read-only" tag in the toolbar was removed — it describes the table, and putting it in the
  value status bar would blur it with global statistics.
- **No JSON beautification for stream fields**: fields are a flat `key=value` list rather than a nested
  structure, so re-indenting only stretches row height and cuts how much fits on one screen; they are
  shown as-is (unlike hash).
- **stream field column truncates to one line**: a field may be a long JSON blob or text, and
  `pre-wrap` would blow a single row up to a dozen lines, leaving two or three messages per screen;
  `nowrap` + `ellipsis` keeps row height consistent, with the full content available via tooltip or
  context-menu copy.
- **stream entry ID sorting**: **segment-wise numeric comparison** of "millisecond timestamp + sequence".
  Plain string comparison puts `…-10` before `…-9`, while Redis increments the sequence numerically.
- **Dialog button icons**: footer buttons all carry an icon before the text, provided by
  `src/components/DialogIcon.tsx`. Icons are named **semantically** (`cancel` / `save` / `close` /
  `check` / `test` / `copy` / `add` / `edit` / `trash`) — callers care about what the button does, so
  reshaping an icon does not require touching every call site.
  Spec: 16×16 viewBox, `stroke: currentColor` (follows the button text colour, works on primary and
  secondary buttons alike), 1.5 stroke (slightly heavier than inline table icons, since dialog buttons
  use a larger font).
  It is a component rather than inlined paths: the same icon set appears on 25 buttons across 12
  dialogs, and inlining would scatter hundreds of duplicate path lines through the codebase.
- **Dialog button radius**: footer buttons use the pill shape (`border-radius: 999px`).
  All 12 dialogs share `.dialog-foot`, with the rule centralised in `src/styles/main.css`.
  **The selector must carry two classes** (`.dialog-foot button.btn`): `body .dialog-foot button`
  loses against the component-level `.btn` rule — **a class selector outranks any number of element
  selectors**, so adding more `body`/`button` never buys a class of specificity and the rule is
  silently overridden (no error, the radius simply does not change).
  `ConfirmDialog`'s confirm button uses its own `.confirm-btn` class (without `.btn`), so it is not
  covered by that rule and declares the pill radius directly in the component.
  A pill's curved ends make equal horizontal padding look tighter, so the horizontal padding is
  slightly increased to compensate.
- **Dialog dragging**: all 12 dialogs can be dragged **by their title bar**.
  Provided by `src/hooks/useDialogDrag.ts` (`dragStyle` on `.dialog`, `onDragStart` on `.dialog-head`).
  Key points: movement uses `transform` rather than `top/left` (no reflow, and no fight with the
  flex-centred initial position); only the title bar initiates it (inputs and text selection in the
  body need normal mouse behaviour); the offset is clamped inside the viewport per dialog size
  (otherwise a dialog dragged off-screen has unreachable buttons); while dragging, `body` gets
  `.dialog-dragging` to lock the cursor and disable selection.
  Note that `body`-level rules must live in `src/styles/main.css`; component-scoped style files must
  not declare rules that attach to `body`.
- **stream entry viewer**: the first context-menu item, "View full content", opens
  `ViewStreamEntryDialog.tsx`. Fields in the table are truncated to one line, and the whole point of
  the viewer is **seeing everything**:
  fields are parsed into a **key-value table** (JSON objects and `key=value` both supported), with the
  value column **wrapping instead of truncating** (long values cap at 220px and scroll internally);
  when no structure can be parsed it falls back to the raw text (no explanatory copy — just show the
  content, rather than piling prose into a read-only dialog).
  The field area has a **"fields / JSON" view switch** at the top right, styled exactly like the
  "tree / flat" switch in the home page `KeyBrowser` (same border, same font size, accent fill when
  selected) — the same interaction looking different in two places reads as two different controls.
  The field view splits everything out for checking one field; the JSON view shows the beautified full
  text for copying wholesale. **The switch hides itself when the content is not JSON** (forcing
  `key=value` through a formatter only yields a quoted string).
  The dialog also shows the entry ID's **readable time** (converted from the millisecond timestamp) and
  its position `#N / total`.
  It is a separate component rather than a reuse of the edit dialog: the latter has an editable
  textarea in the middle, and an editable box with no Save button in a read-only log would be a
  semantic contradiction.
- **stream statistics**: the footer shows entry count / matches / total bytes / **entry ID range** (the
  message time span; long IDs are abbreviated with the full value on hover).
- **Switching keys closes every row menu**: hash / list / set / zset / stream each keep independent
  menu state, all cleared by `closeAllRowMenus()` (called on Esc, window resize and key switch) —
  closing only the current type leaves a popover that "appears out of nowhere" when you switch back.
- **Column resizing (hash / zset)**: each header cell has a drag handle on its right edge (a hairline
  appears on hover, turning accent while dragging); drag to resize, **double-click to reset**. Only
  hash and zset support it, and **only for the current session** (deliberately not persisted).
  Implementation notes: widths are driven by the CSS variables `--w-first` / `--w-second`, so dragging
  changes one number instead of concatenating a `grid-template-columns` string; the handle is
  absolutely positioned against the **header cell** rather than being its own grid item, which would
  add a column and misalign header and body; the width is computed as "start width + total delta"
  rather than accumulated step by step, avoiding sub-pixel drift; the range is clamped to 80–900px.
  While dragging, `body` gets `.col-resizing` to lock the cursor and disable text selection.
- **Header style**: weight 600 in the secondary colour (`--text-secondary`), against body rows in the
  primary colour at normal weight. Bolding without brightening gets muddier on dark themes — bold text
  at a small size and low contrast actually reduces legibility, so the two must move together.
- **Sort indicators are SVG triangles** (`src/components/SortIcon.tsx`), replacing the `⇅ / ↑ / ↓`
  characters: character arrows differ in weight and baseline across fonts, and `⇅` in particular
  smears at small sizes; a triangle is pure geometry, so scaling and alignment stay controllable. The
  three states are **unsorted (both triangles, opacity 0.28, rising to 0.55 on hover)** / **ascending
  (solid up triangle)** / **descending (solid down triangle)**, using `fill: currentColor` to follow the
  header and inheriting the `.th.on` accent colour when sorting is active. It is a component rather
  than six repeated ternaries.
- **Local updates after an action**: deleting / inserting / editing list elements and hash fields, and
  deleting a hash field, **touch only the affected data instead of re-reading the whole table**.
  The reason: `refreshSelected()` runs `selectKey` and sets `loadingValue`, flashing the skeleton — a
  one-row change looks like a full page reload.
  `dropElementLocally()` / `insertElementLocally()` / `replaceElementLocally()` /
  `renameFieldLocally()` mutate `selectedValue` directly and keep `length` in sync with zero IPC
  round trips, while maintaining related state (the field TTL cache, clearing the selection when the
  last element is deleted).
  **Reads are still kept** for: the toolbar refresh button (the user asked for a re-read), the
  auto-refresh timer (its purpose is freshness) and setting a field TTL (the TTL is computed
  server-side).
- **Refresh vs. skeleton**: `selectKey` takes a `silent` flag to distinguish two kinds of read —
  **switching keys** shows the skeleton (the whole content is replaced, and the skeleton avoids layout
  jumps); **refreshing the current key** (toolbar refresh / auto-refresh / after saving a dialog /
  changing a field TTL) sets `state.refreshingValue` and overlays a **translucent veil with a spinner**
  on the value area, leaving the page structure and interactive regions (header, toolbar, footer)
  intact. Translucency rather than a solid fill says "the content is still there, just updating",
  semantically distinct from the skeleton's "content is about to be replaced".
- **Loading animation**: clicking a key shows a **skeleton** on the right (header bar / toolbar / six
  placeholder rows), each row offset by 70ms for a top-down flow. A skeleton rather than a spinner
  because it preserves the real layout dimensions, so nothing jumps when data arrives.
- **hash auto-refresh**: a **slider switch** in the toolbar (32×18; the track turns accent, the knob
  slides and a breathing dot animates when on), not a native checkbox look. Note that the global
  `input { background / border / padding }` rule hits this control, so the native input needs
  `appearance: none` and each of those properties overridden (`opacity: 0` alone still shows the
  default box).
  When on it re-reads the current hash **every 5 seconds** (off by default).
  Three situations skip a tick to avoid interrupting work or piling up requests: a dialog is open
  (edit / TTL / rename menu), a context menu is open (it is anchored to a specific row), or the
  previous read has not returned (no stacking on slow connections).
  It switches off automatically when moving to a non-hash type, and the timer is cleared on unmount.
- **hash single-row selection**: click a row to select (accent bar on the left, tinted background,
  highlighted number), click again to deselect; right-clicking selects the row as well, so the menu
  target matches the highlight; the footer shows the selected field name.
  Selection and hover are clearly distinct — hover disappears with the mouse, selection persists.
- **hash field-level TTL (Redis 7.4+)**: `HEXPIRE` / `HTTL` / `HPERSIST` arrived in 7.4.0, and older
  versions answer `unknown command` rather than degrading gracefully.
  The UI **renders the TTL column based on the connection's `redis_version`**, conservatively hiding it
  when the version is unknown; the column is clickable to set a TTL (numeric box + common values +
  permanent), and the footer explains when the capability is unavailable.
  Version checks and capability derivation live in `src/utils/redisCapability.ts` for easy extension.
- **Version information**: the connection menu gains "Version info…", showing the version and
  deployment mode, **capability findings** (field-level TTL, ACL, threaded IO and so on) and detailed
  fields grouped by INFO section (Server / Clients / Memory / Persistence / Stats / Replication / CPU /
  Keyspace), with a "key items only" toggle and "copy full INFO".
- Value editing: never inline; a dedicated dialog opens from the ⋮ menu, and writes carry the original
  TTL so a full key rebuild does not lose the expiry.
- Key actions: rename, TTL change, delete (all via the menu, delete with a second confirmation).
- CLI console: command parsing (quotes supported), result formatting, history (↑↓).
  **Dangerous command guard**: `FLUSHALL` / `FLUSHDB` / `SHUTDOWN` prompt for confirmation and require
  typing the command name literally (not a soft "click to confirm"), and cancelling leaves a record in
  the console.
- **Paged loading for large keys**: collection types read 500 elements at a time (`VALUE_PAGE_SIZE`)
  and a single key accumulates at most 20,000 (`VALUE_PAGE_MAX`). hash / set continue with
  `HSCAN` / `SSCAN` cursors, list / zset with offsets, and stream with the last entry ID of the
  previous page (the boundary entry is re-read and dropped for older servers). The footer shows
  "loaded / total"; refreshing a key re-reads as many elements as are already loaded, so a large key
  does not jump back to page one. SCAN may return members twice across pages, so set merges
  de-duplicate and hash merges by field name.
- **Incremental Redis key-list refresh**: the toolbar refresh calls `refreshKeys()` and rescans the current
  pattern up to the number already loaded, swapping the list only when the result arrives — no
  clearing and no skeleton flash. Unchanged keys reuse their original object references so rows do
  not re-render; when the selected key is missing from the new result it is verified with a
  single-key lookup, and the value pane is cleared only after it is confirmed gone (SCAN never
  guarantees every key in one pass).
- **Virtual scrolling in the value area**: hash / list / set / zset / stream use `VirtualRows`.
  Row heights depend on content, so each row is measured with a ResizeObserver and cached; prefix
  sums + binary search locate the viewport rows and equal-height spacers fill the rest. Row elements
  receive their ref through `cloneElement` without an extra DOM wrapper, so the table's flex / grid
  layout, hover states and sticky footer stay exactly as they were. Below 40 rows everything renders
  (windowing would cost more than it saves). string's line-number view is handled by
  `VirtualStringLines`: exact virtualisation with fixed row heights when wrapping is off, and an
  estimate plus a generous overscan when wrapping is on — line numbers always remain.

**Interface capabilities**

- **Theme**: follow system / light / dark, following the system by default; the choice is persisted
  to `localStorage`, and an inline script in `index.html` presets `data-theme` on the first frame to
  avoid a flash. The window background follows the system too.
- **Key tree**: keys are split on the separator (default `:`, configurable to `/`, `-` and so on) and
  folded level by level, **collapsed by default** (the "collapse all" button shows as selected).
  Supports expanding level by level, expand-all / collapse-all (buttons carry selected state, turning
  into neither-selected "custom" once you adjust levels by hand) and a one-click switch back to flat
  view.

  **When collapse state resets**: only when the **dataset identity** (connection + database + match
  pattern) changes — those three decide which keys you are looking at, and the old tree is meaningless
  after a switch.
  **Deleting / creating / renaming a key is just data change, and the user's expand-collapse state is
  preserved in full.**
  The criterion is deliberately dataset identity rather than "did the tree structure change": the
  latter misfires on paging, deletion, filtering and any other data change, collapsing a directory the
  user just opened (or the reverse).
  "Continue scanning" (incremental append) likewise preserves the current expansion.
- **New key**: the ＋ button in the key browser toolbar opens a dialog for string / hash / list / set /
  zset, with initial content and an optional TTL; on success the ancestor path expands and the new key
  is selected.
  Container types require at least one element (a Redis container key only exists once it has one).
- **Connection import/export (JSON)**: the sidebar-header import/export button (transfer icon) opens a
  menu with "Import connections…", "Export connections…" and "Import from connection string…", and the
  home page's "Import from connection string" button reuses the same dialog. Transfer files carry their own header,
  `{ format: "keyper.connections", version: 1, exportedAt, appVersion, includesCredentials }`, and
  cover Redis / Memcached plus multi-hop SSH settings; export is always exhaustive in v1, with no
  per-connection selection. They are deliberately separate from the internal `connections.json`
  (a bare array of `enc2:` ciphertext bound to the session key, which cannot be decrypted on another
  machine).

  - **Credentials are excluded by default**: Redis passwords and SSH passwords / private keys /
    passphrases are stripped unless "include credentials" is ticked, which requires a second
    confirmation and states plainly that the file will hold plaintext. Entries are built from a field
    allowlist: `pinned` stays in the internal config but is not written to transfer files, and
    `credentialError` is runtime-only; neither is exported. A saved but
    temporarily disabled tunnel is written as `sshEnabled: false`, so the importing side does not
    re-enable it just because an `ssh` block exists.
  - **Import preview**: before applying, every entry shows its engine, address, database / TLS / SSH
    jump host and credential badges, ID / name conflicts with existing configs, whether it is
    connected, and the file's export time and app version. Malformed or invalid entries (out-of-range
    ports, duplicate IDs, …) are listed separately and **do not block the valid ones**.
  - **Merge policy**: new IDs by default, with duplicated names gaining ` (2)`, ` (3)`; an optional
    "overwrite by ID" mode matches IDs only and preserves the existing pin. **Connected entries are
    skipped in overwrite mode** — rewriting the saved config would not rebuild the in-memory session,
    and "the list shows a new address while the client still talks to the old instance" is more
    dangerous than refusing. The list is updated in place afterwards without a full bootstrap, so
    connection state and open tabs are untouched.
  - **File IO stays in the main process**: the renderer passes options only; choosing the file,
    reading, writing and validation all happen in the main process, and the preview is handed back
    through a one-time token valid for five minutes, so the renderer never sees a file path.
- **Batch URI import**: one dialog, single and batch modes. A single URI is parsed and shown with a
  masked password, database and TLS state, then "Fill into form" carries it into the new-connection
  dialog. Batch mode takes one connection string per line — `redis://`, `rediss://`,
  `memcached://` or bare `host[:port]` — ignores `#` comments and blank lines, and caps at 200 lines.
  Each line shows its number, engine, address, auth state and error reason (out-of-range port,
  Memcached not supporting auth / a database number, …); **only valid lines are imported**, with the
  original line numbers kept for cross-checking.
- **Connection menu**: connect / disconnect, refresh server metrics, **version info**, test connection,
  edit config, clone connection, copy connection URL (`redis://…`), delete connection.
- **SSH tunnel**: reach a Redis instance that only answers on an internal or loopback address through a
  jump host. Tick "connect through SSH tunnel" in the new-connection dialog to expand the settings:

  | Field | Notes |
  | --- | --- |
  | Jump host / port | The SSH server, port 22 by default |
  | SSH user | Account used to log into the jump host |
  | Authentication | **Password** or **private key** (paste it or read it from a file) |
  | Key passphrase | Fill in when the key itself is encrypted; leave empty otherwise |

  How it works (`electron/services/ssh-tunnel.ts`): after the SSH connection is established, a
  system-assigned free port is opened on local `127.0.0.1`; every local connection opens a
  direct-tcpip channel to `target:port` via `forwardOut` and pipes both ways.
  ioredis only talks to the local port — **the layers above know nothing about SSH**.

  - Why not hand a single `forwardOut` channel to ioredis: ioredis opens and reopens connections on its
    own and cannot accept an already-established socket; a local listening port is the only way to keep
    plain-TCP semantics.
  - Tunnels are cached per connection id: `test` and `connect` on the same config create one tunnel,
    avoiding duplicate SSH handshakes and rate limits on the jump host.
  - **Lifecycle**: opened when the connection is established, closed on disconnect / connection failure
    / probe completion, leaving no idle sessions on the jump host.
  - **Credential safety**: the SSH password and key passphrase are treated like the Redis password and
    encrypted with `safeStorage` before hitting disk (the key body itself is not encrypted — the user
    pasted it from a local file that already sits on disk, and encrypting it would only slow reads and
    writes).
  - The connection row shows an `SSH` badge (jump host on hover), so a failing connection cannot be
    confused between "direct address" and "jump host address".
- **CLI console collapsed by default**: the command line is a low-frequency capability, and leaving it
  expanded permanently costs about a quarter of the vertical space. By default only a single entry row
  remains (title + current connection hint) and a click expands it; the collapsed state is not
  persisted, so every launch starts collapsed.
- **Server overview cards**: when connected but no key is selected, the right-hand side shows three
  equal-width cards — **server** (Redis version / mode / process ID), **memory** (used memory / Lua
  usage / ops per second) and **status** (clients / total keys / hit rate), each with a semantic icon
  before the title.
  The top shows "connection name + host:port + SSH badge" and **a single refresh button** that
  refreshes both the overview and the details below (both come from one INFO call; refreshing them
  separately would show inconsistent numbers); the button is disabled and its icon spins while
  refreshing. The hit rate is coloured by threshold (≥95% normal, <90% flagged).
  Cards use `auto-fit + minmax(200px, 1fr)` and wrap when squeezed below the threshold.
  Note: the Lua memory field differs by version (7.0+ has `used_memory_lua_human`); earlier versions
  fall back to the byte count in `used_memory_lua` and convert it.
- **Redis info card**: the full-width card below the overview, showing every field grouped by INFO
  section (Server / Clients / Memory / Persistence / Stats / Replication / Cluster / Keyspace).
  - **Loaded on demand**: a full INFO can be tens of KB, so it is not fetched with the connection but
    once when first rendered; switching connections clears and refetches it, so instance-bound fields
    like `run_id` and `config_file` never bleed across connections.
  - Sections use CSS `columns` to flow naturally (field counts vary widely, and a fixed grid would
    leave large gaps) and collapse individually; field names are localised, and rare ones not in the
    map are shown as-is.
  - Over-long values are ellipsised with a tooltip, keeping the panel scannable rather than fully
    exposed.
- **Monitoring charts**: the Redis overview's "Monitoring" tab samples every 2 seconds and keeps up
  to 450 points, with 1m / 5m / 15m windows and pause / clear; six metrics (memory, ops/sec,
  clients, hit rate, keys, evictions) each get a self-drawn SVG sparkline plus the min / max of the
  current range. Cumulative counters (evictions) become a per-minute increase over a 60-second
  window, and hit rate is cumulative since server start. The tab and its samples stay alive across
  tab switches, so history never restarts. Memcached reuses the same sampling and drawing skeleton
  with `stats` as the source: ops/sec is the difference of cumulative command counters (get / set /
  touch / delete / incr / decr / cas) divided by elapsed seconds, and evictions are drawn as a
  per-minute increase.
- **Keyspace notifications**: the overview's "Keyspace notifications" tab toggles the
  `notify-keyspace-events` channel flags (K / E) and type flags (A, g$lshzxetd, m, n) and writes
  them back, with a live value preview; A is an alias for g$lshzxetd, so its types show as
  implicitly selected. Listening uses a dedicated subscriber connection (subscribe-mode connections
  cannot run ordinary commands, and it is independent of Pub/Sub) and subscribes to `keyevent`
  only — it mirrors `keyspace`, and subscribing to both would push two events per action. The
  stream keeps the latest 200 events, auto-scrolls to the bottom and filters by event / key /
  channel; switching connections or leaving the overview unsubscribes, leaving no ghost connection.
- **Welcome page**: with no connections configured, the main area shows the local runtime (Electron /
  Chromium / Node / V8 / platform) and Redis quick reference (default port, connection string format,
  common commands).
- **Global settings**: UI font size (12–16px, all sizes derived from `--fs-base`), UI font, code font,
  density, keys per page, default key separator, delete confirmation, log retention days, plus
  **theme, view mode (tree/flat), CLI expanded state, last used connection and database, tree expansion
  state**; persisted in `settings.json`.
  - **Location (portable mode)**: `config/` next to the executable — copy the whole folder and all
    settings and logs come along. If the program directory is not writable (installed under
    `C:\Program Files\`, say), it falls back to the system directory (Windows `%APPDATA%\Keyper\`) and
    the settings UI states the reason.
  - The `KEYPER_CONFIG_DIR` environment variable can point anywhere.
  - Resolution lives in `electron/services/config-path.ts` (result cached, so every read and write does
    not re-probe with a test file).
- **Operation log**: records **manual actions only** (CLI commands, key create/update/delete, connection
  and config changes). Recording happens at the IPC layer, so automatic work inside the main process
  never passes through IPC and is naturally excluded; read operations (scan / value / info) are not
  recorded either, so browsing does not drown out the important entries.
  Files are sharded by day under `<config dir>/logs/yyyymmdd.log`, one line per record for easy
  grepping, filterable by date / connection / keyword, with expired files cleaned up automatically
  (30 days by default).
  **Operations severity**: deletions are red (`danger`), changes (writes / creates / renames / TTL /
  saving config) are amber (`change`) — a colour bar on the left plus a tinted action name, with a
  one-click "changes only" filter that hides command runs and connection events.
  Severity is derived from action-name keywords in `logSeverity()` (`src/utils/log.ts`), so new actions
  fall into place automatically; `FLUSHALL` / `FLUSHDB` / `SHUTDOWN` typed in the CLI are marked
  `danger` too (the detail text is matched as well).
- **Key list paging**: cursor-based `SCAN` loading, with "loaded N / total in db" at the bottom and
  "load more" (one more page) plus "load all" (scan until the cursor is zero, capped at 5,000 keys so
  the UI stays responsive).
- **Memcached batch operations**: after entering batch selection in the key browser, the action bar
  offers TTL, prefix rename and batch delete; delete asks for confirmation first. The value area
  becomes `MemcachedBulkOpsPanel` (same skeleton as the Redis batch panel): the list is searchable
  and sortable by key / TTL / size / state, and each row shows its current and target value.
  Execution walks the list one key at a time and can be stopped midway. Prefix rename only touches
  matching keys; an existing target is skipped and marked failed instead of being overwritten.
  When the task ends the key list refreshes with a single broadcast, so N keys do not trigger N full
  enumerations.
- **Key context menu**: tree and flat modes share one menu (tree nodes emit the right-click and
  `KeyBrowser` renders it at the top level) — one menu per recursive node would fill a long list with
  hidden popovers.
  There are **two shapes**, decided by "has children + is it a real key" (**not by depth**):

  | Target | Condition | Menu |
  |---|---|---|
  | Single key | Flat item / any key that exists (`node.leaf`) | View value · Copy (name / value / as command) · Manage (rename / TTL) · Delete key |
  | Subtree | Top-level node **and has children** (`depth === 0 && children.length > 0`) | **Batch delete N keys** |

  ⚠️ **Top level is not the same as subtree**: a key without separators (such as `healthcheck`) is also
  top-level in the tree, but it is an atomic node, not a prefix — it must use the single-key menu, or
  you lose every single-key action and end up with the awkward "batch delete 1 key".
  A subtree target represents a prefix, and deleting means **deleting every key under that prefix**
  (all levels inside, plus the node itself if it is also a key). Deep directory nodes (children only,
  not a key themselves) do not respond.
  **Right-clicking an atomic key selects the row** (selection only, no value read — use "view value"
  in the menu); a prefix subtree is not selectable, since it is not a key and has no value.
  "Copy value" reads once when the target is not the current key (the key list holds metadata only);
  "copy as command" generates **read commands only** (`GET` / `HGETALL` / `LRANGE`…), never destructive
  ones, so a careless paste cannot run them.
  Menu icons use SVG (`DialogIcon`) rather than emoji or special characters — emoji render through
  system colour fonts, clash with line icons and differ across platforms, while symbol characters shift
  baseline and width with the font and stop lining up.
  The menu **measures its real size after rendering** before flipping and clamping (the two shapes
  differ about threefold in height, and a fixed estimate would make short menus jump); Esc / blank click
  / window resize all close it.
- **Delete confirmation**: deleting a key prompts first, in four layers — one-line summary + structured
  details + preview + risk note. A single key shows **name / type / expiry** so the target can be
  verified; a batch shows the **count** and the **list of key names** (marked "truncated" beyond 30).
  The confirm button is the danger colour and its label follows the count ("Delete 12 keys"). Can be
  turned off in settings.
- **Tooltips**: the project **never uses native `title`**; all tooltips are self-drawn.
  Native tooltips are drawn by the OS, appear after about a second and cannot be styled — a bright
  bubble in a dark theme is jarring.
  The React version spreads `tipProps()` onto the element (`src/components/tip.ts`) without adding DOM
  nodes, and a single global bubble is mounted once by `AppTooltip.tsx` in `App`:
  ```tsx
  <button {...tipProps('Copy all content')}>…</button>        {/* plain text */}
  <span {...tipProps(row.field)}>{row.field}</span>          {/* dynamic text */}
  <button {...tipProps({ text: 'Re-read this key', placement: 'bottom' })}>…</button>
  ```
  Rules: **above by default, flipping automatically when there is no room**; wraps beyond 40 characters
  (`maxWidth: 320px`) while short labels stay on one line; clamped horizontally inside the viewport;
  hides on scroll / resize / click / unmount.
  The positioning algorithm is covered by `tests/unit` and by browser probe scripts.
  **Nested bindings** (a tab that contains its own close ×) get dedicated handling: moving the
  pointer from the child back onto the parent restores the parent's tooltip instead of losing it —
  the pointer never left the parent, so the parent's `mouseenter` never fires again.
  ⚠️ **`tipProps` and `title` must not coexist** — the browser still shows the native tooltip and the two
  bubbles overlap. Note also that `title` on components such as `PromptDialog` is a **component prop**
  (the dialog title), not a tooltip; do not "fix" it.

**Engineering and distribution**

- **In-app updates**: the packaged build checks GitHub Releases' `latest.yml` from the home page
  update entry and bottom-bar status popover and can download and install a new version directly.
  Downloads are differential via blockmap — only blocks that differ from the local installer are
  transferred — and progress is pushed from the main process (percent / transferred / total /
  speed). Hiding the popover does not stop the download; a completed download defaults to manual
  confirmation, and install-on-exit and timed reminders are separate explicit choices, with timed
  reminders never triggering installation. Unpackaged builds have no `app-update.yml`, so the
  in-app updater is skipped and the panel falls back to the release-page check.
- **CI and releases**: two GitHub Actions workflows — `ci.yml` runs i18n checks, type checking, unit
  tests and a build on every push / PR; `release.yml` responds to a `v*` tag (or a manual run), first
  verifying that the tag matches `package.json`, then building NSIS on Windows and uploading the
  installer, `latest.yml` and blockmaps before publishing the Release. A manual run only builds by
  default.
- **Smaller installer**: Electron runtime locales are cut from 50+ to the three the UI actually uses
  (en-US / zh-CN / zh-TW / ja / ko / ru), renderer dependencies moved to devDependencies, and asar keeps only
  production dependencies (ioredis / ssh2 / electron-updater and friends). The installer drops from
  84.0 MB to 75.4 MB (-10.3%) and app.asar from 18.9 MiB to 3.7 MiB.

## Security

- The renderer enables `contextIsolation` and disables `nodeIntegration`; main-process capabilities are
  reachable only through whitelisted IPC
- Connection passwords are encrypted with the system keychain where available, degrading to plaintext
  storage only when it is not (marked with a `raw:` prefix)
- Exported connection files exclude credentials by default. With "include credentials" ticked,
  Redis / SSH passwords, private keys and passphrases are written to the chosen file as **plaintext**
  with no second layer of encryption, so the file must be handled with care
- Automatic updates pull from the configured GitHub Releases feed over HTTPS, and the installer and
  incremental metadata must be published from the same source. The Windows installer is not code-signed
  yet; add signing before public distribution to avoid SmartScreen warnings.
- The renderer runs with `sandbox: true`: the preload keeps only `require("electron")`, so neither the
  renderer nor the preload can reach `require` / `process` / `module` / `Buffer` — capabilities are
  exposed solely through `contextBridge`
- A strict `Content-Security-Policy` (`default-src 'none'`, no `unsafe-inline` for scripts or styles) is
  applied: in production it takes effect via a `<meta>` tag in the built HTML (response headers do not
  apply to `file://`), while the dev server gets a second policy that allows HMR. The sha256 of the
  first-paint theme script is written by `scripts/csp-hash.mjs` at build time and can be verified with
  `npm run csp:check`
- In-app navigation, `<webview>` attachment and Chromium permission requests are all denied; external
  links are handed to the system browser and only https URLs on trusted hosts (GitHub) pass




