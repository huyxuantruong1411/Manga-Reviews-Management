# Frontend Application (React 19 + TypeScript + Vite)

> **Documentation**: Refer to [`docs/ai-context.md`](../docs/ai-context.md) and [`docs/development.md`](../docs/development.md).

## Quick Overview

- **Core Framework**: React 19, TypeScript 6, Vite 8, React Router v7 Data Router (`createBrowserRouter` + `useBlocker`)
- **UI, Themes & Shortcuts**: Tailwind CSS v4, shadcn/ui (`radix-nova`), Lucide Icons, 5-palette appearance & 4 display layouts (`useAppearance` + `src/themes.css`), centralized keyboard shortcuts (`ShortcutProvider` + `?` help dialog)
- **Analytics & Rich Editor**: Recharts + Perspective WASM (`@perspective-dev/*` in `/insights?view=explorer`), TipTap WYSIWYG with Gemini AI assistant
- **Path Alias**: `@/*` maps to `src/*`

## Common Commands

Run from the repository root:
```bash
# Start frontend dev server
pnpm --dir frontend dev

# Lint/format, typecheck, and build bundle
pnpm --dir frontend run check
pnpm --dir frontend run typecheck
pnpm --dir frontend run build

# Run Playwright E2E, UX geometry audit, and axe-core accessibility audit
pnpm --dir frontend run test:e2e
pnpm --dir frontend run test:ux-audit
pnpm --dir frontend test:a11y

# Capture multi-viewport screenshots + HTML overflow/broken-image report
pnpm --dir frontend run test:visual -- --all-routes --html-report
```
