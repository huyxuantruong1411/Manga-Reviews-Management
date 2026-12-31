# ADR-003: App Shell v2 & Design System v2

> **Status**: Accepted — Implemented (`3d8d3e7`) & Regression-Verified (`NX-08`)  
> **Date**: 2026-12-21 (recorded 2026-12-25)  
> **Scope**: Global frontend shell, navigation, command palette, settings dialog, design tokens, and CI UI debt ratchet.

---

## 1. Context & Problem Statement

As the application expanded across Manga Library, Reviews, Vision V3, Translation Studio, Analytics, Insight Studio (`/insights`), and Semantic Lab (`/semantic-lab`), the legacy `Layout.tsx` shell accumulated:
- Fragmented navigation and redundant top-bar chrome that compressed vertical workspace area on `375px` mobile and `1280px` laptop viewports.
- Mixed ad-hoc styling (raw palette utilities, arbitrary font sizes, inline styles) without a guardrail preventing regressions.
- Missing global command search (`Ctrl+K`) and centralized settings access.

## 2. Key Architectural Decisions

1. **Unified App Shell (`Layout.tsx` + `navigation.ts`)**:
   - Collapsible desktop sidebar + mobile `Sheet` drawer driven from a single typed navigation catalog (`navigation.ts`).
   - Added `CommandPalette` (`Ctrl+K`), `GlobalSettingsDialog`, `/settings` (`SettingsPage.tsx`), `/design-system` (`DesignSystemPage.tsx`), and `NotFoundPage`.
   - Integrated `LiveActivityPill` in the shell header for non-blocking background job telemetry.
2. **Design System v2 (`shadcn/ui` + Pattern Primitives)**:
   - Expanded `frontend/src/components/ui/` with standard `radix-nova` primitives (`accordion`, `alert`, `breadcrumb`, `command`, `dropdown-menu`, `hover-card`, `input-group`, `kbd`, `label`, `radio-group`, `sheet`, `slider`, `sonner`, `switch`, `table`, `textarea`, `toggle`, `toggle-group`).
   - Added reusable domain-agnostic pattern components in `frontend/src/components/patterns/` (`PageShell`, `Workbench`, `ChartCard`, `StatCard`, `DataState`, `FilterBar`, `MangaCover`, `StatusBadge`).
   - Standardized semantic CSS tokens (`bg-background`, `text-foreground`, `bg-success-subtle`, `bg-warning-subtle`, `bg-destructive-subtle`, `brand-orange`) supporting both light and dark modes with WCAG 2.1 AA contrast.
3. **CI UI Debt Ratchet Guard (`scripts/ci/check_ui_debt.py`)**:
   - Tracks 13 UI debt metrics against `frontend/ui-debt-baseline.json` (raw HTML controls, legacy CSS vars, raw gray/zinc/slate classes, tiny text `<=11px`, hex literals, inline `style={{}}`, arbitrary `z-[n]`, `animate-spin` spinners, native `confirm/alert/prompt`, largest TSX line count).
   - Blocks any PR or commit that increases any metric (`delta > 0`), allowing gradual incremental migration without blocking feature delivery.

## 3. Verification & Guardrails

- **Production Bundle Sizes (`vite build`, 2026-12-25)**:
  - `index`: `773.76 kB` (gzip `247.36 kB`)
  - `index.css`: `346.17 kB` (gzip `48.59 kB`)
  - `SemanticLabPage`: `158.81 kB` (gzip `38.86 kB`) — `ReviewTab` `50.76 kB`, `RunsTab` `44.44 kB`, `ExportsTab` `29.74 kB`, `LibraryTab` `29.42 kB`
  - `InsightsPage`: `443.94 kB` (gzip `111.07 kB`); lazy `OlapExplorerView`: `628.90 kB` (gzip `186.15 kB`)
- **Automated `NX-08` Verification Results**:
  - `scripts/ci/check_ui_debt.py`: **PASS (`+0` delta across all 13 metrics)**.
  - `tests/semantic-ux-audit.spec.ts` (`--project=desktop-chrome --workers=1`): **2/2 passed** (`axe_serious_critical: 0`, `axe_color_contrast: 0`, `max_nodes_below_12px: 0`, `max_horizontal_overflow_375_px: 0`, `silent_mutations_count: 0`, `reduced_motion_max_duration_ms: 0`, `settings_initial_requests: 3`, `tour_axe_serious_critical: 0`).
  - `tests/ux-audit-semantic.spec.ts` + `tests/ux-audit-pages.spec.ts` (`--workers=2`): **12/12 passed** (`desktop-chrome` + `mobile-chrome`, covering all 13 non-Semantic-Lab routes + Semantic Lab stress cases).
  - `tests/semantic-lab.spec.ts` (`--workers=2`): **36/36 passed** (`desktop-chrome` + `mobile-chrome`).
  - `scripts/visual_responsive_check.py`: **30/30 snapshots** across 5 routes (`/`, `semantic-lab?tab=exports|review|library`, `insights`) × 6 viewports (`375..1920px`) with **`0px` horizontal overflow** and `0` broken images after fixing `PageHeader.tsx` (`sm:flex-row` → `lg:flex-row` and `min-w-0 max-w-full lg:shrink-0` on `actions`, which resolved a `28px` horizontal overflow & title-crush regression on `/insights` at `768px` tablet with the persistent sidebar open).

## 4. Rollback Plan

If a critical shell-level regression appears that cannot be hot-fixed forward:
1. Revert commit `3d8d3e7` on a dedicated rollback branch (`git revert 3d8d3e7`) — `backend/` APIs and MongoDB schemas are untouched by App Shell v2.
2. Restore previous `frontend/src/components/layout/Layout.tsx` and `frontend/src/App.tsx` while keeping any subsequent semantic or analytics feature commits (`ffc49c1`, `71b678a..771b5bd`) isolated.
3. Note that removing `scripts/ci/check_ui_debt.py` from `.github/workflows/ci.yml` is only permitted during an emergency rollback and must be restored in the follow-up fix.

## 5. UX/UI Upgrade Addendum (v0.23.0 — 2026-12-30)

- **Centralized Keyboard Architecture**: [`frontend/src/lib/shortcuts/registry.ts`](../frontend/src/lib/shortcuts/registry.ts) (8-step input/IME/modifier/modal guard, non-Latin `e.code` fallback) + [`frontend/src/hooks/useShortcuts.tsx`](../frontend/src/hooks/useShortcuts.tsx) (single `window` keydown listener, scope stack suppressing single-key globals inside `"reader"`, 2-key `g <key>` chords with 400ms floating hint card, single-key shortcut toggle in Settings, [`ShortcutHelp.tsx`](../frontend/src/components/shortcuts/ShortcutHelp.tsx) `?` dialog, ARIA `Tabs` `1`–`7`, single-Tab-stop roving grid tabindex).
- **5-Palette Appearance & 4-Level Motion System**: [`frontend/src/hooks/useAppearance.tsx`](../frontend/src/hooks/useAppearance.tsx) (`appearance.v1` with legacy `theme` migration, pre-paint script in `frontend/index.html`, live `matchMedia` & cross-tab `storage` sync) + [`frontend/src/themes.css`](../frontend/src/themes.css) (`editorial`, `paper`, `sakura`, `screentone`, `contrast` across light/dark, verified 10/10 WCAG 2.1 AA via `@axe-core/playwright`), 4 motion tiers (`system`, `full`, `subtle`, `off` preserving `.animate-spin`/`.spinner-icon`), `Shift+T` live-preview theme picker in `CommandPalette`, and circular View Transition theme reveal (`applyWithReveal.ts`).
- **Data Router, Draft Safety & UI Debt Ratchet**: React Router v7 Data Router (`createBrowserRouter` + `useBlocker` 3-choice unsaved review guard) + [`useDraft.ts`](../frontend/src/hooks/useDraft.ts) localStorage autosave/recovery; Radix `AlertDialog` focus trap & restoration in `useConfirm`/`useAlert` (`native_dialog` debt `1 -> 0`); unified Sonner toasts; offline inline SVG [`CountryFlag.tsx`](../frontend/src/components/ui/CountryFlag.tsx) replacing external `flagcdn.com`; `MangaDetailPage.tsx` split from `6,365` lines into modular files under `frontend/src/features/manga-detail/` (`max_file_lines` `6,383 -> 4,542`).
- **`v0.24.1` Hardening (2026-12-31)**: Flipped `singleKeyShortcuts` default to `false` (opt-in for WCAG 2.1.4 Vietnamese typing) with hard-lock inside `ReviewEditor` (suppressing all non-modifier shortcuts except `Escape`), inline toggle inside `ShortcutHelp`, focus-restoring 3-choice unsaved-exit `AlertDialog` synced with `?review=new|<id>` breadcrumbs, mid-luminance WCAG AA tag contrast auto-darkening in [`tagContrast.ts`](../frontend/src/lib/tagContrast.ts) (e.g. `#ef4444` → `>= 5.0:1` with white text), and ratcheted `frontend/ui-debt-baseline.json` across 8 improved metrics.
- **`v0.25.0` Display Layouts, Anti-Overlap & Cursor Affordances (2026-12-31)**: Added persisted `layout` (`classic`, `mangadex` blurred cover banner, `cinematic` editorial glass, `compact`) in `appearance.v1` (`data-layout` pre-paint in `frontend/index.html`, `themes.css`, `MangaHeroHeader.tsx`, and pickers across `GlobalSettingsDialog`, `SettingsPage`, `ThemeToggle`, `CommandPalette`) with Stream-Safe [`HeroBackdrop.tsx`](../frontend/src/components/ui/HeroBackdrop.tsx); separated floating corner layers (`SteamNotification` top-right, Sonner `Toaster` top-center, responsive `DownloadWidget` bottom-right, `ScrollToTopButton` hidden when expanded); and enforced `cursor: pointer` across interactive primitives (`dropdown-menu`, `switch`, `radio-group`, `slider`, `accordion`, `toggle`) and `@layer base` in `index.css`.
- **`v0.26.0` Centered Dialogs, Mode-Specific Chapter/List UX & `<RatingPicker />` (2027-01-01)**: Standardized centered, balanced [`alert-dialog.tsx`](../frontend/src/components/ui/alert-dialog.tsx) and upgraded `button.tsx` `variant="destructive"` to opaque high-contrast semantic tokens (Dark/Light WCAG 2.1 AA), updating `useAlert`, `useConfirm`, `ConfirmActionDialog`, `TierlistFeedbackModal`, `DetailAuxModals`, `ReviewEditor`, `TierlistBoardPage`, `CreatorTierlistWorkspace`, and `ActionsView`; extracted `frontend/src/components/manga/chapter-storage/` (`ChapterStorageToolbar`, `ChapterStorageList`, `ChapterPagesExplorer`) for distinct `Grid`/`List`/`Gọn` chapter modes, 3-mode Pages Explorer, and `displayLayout` adaptation alongside persisted `Grid`/`List` modes in `ListDetailPage.tsx`; introduced MangaDex + Letterboxd-inspired [`RatingPicker.tsx`](../frontend/src/components/ui/RatingPicker.tsx) backed by [`ratingScale.ts`](../frontend/src/lib/ratingScale.ts) across Hero, Library, and Insights Actions; added `notification-dialogs.spec.ts`, `chapter-storage-manager.spec.ts`, and `rating-picker.spec.ts`; and ratcheted `frontend/ui-debt-baseline.json` down across 10 metrics.
