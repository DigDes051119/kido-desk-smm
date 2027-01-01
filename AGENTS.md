# AGENTS.md — Kido Desk SMM Studio

Standalone desktop (`.exe`), web/PWA, and Android (Capacitor) SMM studio for **Kido Desk** to plan and publish **Instagram** and **Threads** content using Playwright, Material Design 3, and MCP.

## Commands

```powershell
npm.cmd install            # Install root dependencies
npm.cmd run dev:server     # Express API + Android PWA at http://0.0.0.0:4789
npm.cmd run dev:web        # Vite dev server at http://localhost:5173 (proxies /api and /media to :4789)
npm.cmd run typecheck      # tsc --noEmit
npm.cmd run build:web      # vite build -> dist/
npm.cmd run start:desktop  # Launch Electron app (desktop/main.cjs)
npm.cmd run start:mcp      # Start MCP server (mcp/server.mjs)
npm.cmd run build:exe      # build:web + electron-builder --win nsis -> release/
npm.cmd run release:exe    # build:web + electron-builder --win nsis --publish always
```

## Architecture

- **`src/`** — React 19 + TypeScript + Vite frontend (Material Design 3 in `src/theme/m3.css`)
  - `App.tsx`, `main.tsx`, `api.ts`, `types.ts`
  - `components/`: `KidoAdminPanel.tsx`, `CalendarBoard.tsx`, `CommentsPanel.tsx`, `M3Components.tsx`, `NotificationsDrawer.tsx`, `PlaywrightPanel.tsx`, `PostDetailSheet.tsx`
- **`api/`** — Vercel serverless proxy (`kido-admin/[...path].mjs`) for APK/PWA access to Kido Desk admin endpoints
- **`server/`** — Express 5 backend (ESM `.mjs`)
  - `index.mjs`: HTTP API server (port `4789`), serves `dist/`, `/api`, `/media`
  - `kido-admin.mjs`: Kido Desk Admin client (`kido-desk.com.kg` cookie session + direct Kido Desk Supabase RPC fallback)
  - `playwright-engine.mjs`: `playwright-core` automation using system Google Chrome with persistent profile
  - `scheduler.mjs`: reminder/scheduling logic (3 days before post, 4 days before Reels, re-login/2FA alerts)
  - `store.mjs`: local persistence
  - `supabase-sync.mjs`: optional Supabase sync (`supabase/schema.sql`)
  - `seed-content-plan.mjs`: 4-week seed plan (28 cards)
- **`desktop/`** — Electron 36 shell (`main.cjs`, `preload.cjs`), tray & native Windows notifications, `electron-updater` targeting GitHub repo `DigDes051119/kido-desk-smm`
- **`mcp/`** — MCP server (`server.mjs`) using `@modelcontextprotocol/sdk` for AI-agent access to the content plan, analytics, and notifications
- **`mobile/`** — Capacitor Android project (`capacitor.config.ts`, `android/`, `README-ANDROID.md`)
- **`supabase/`** — Database schema (`schema.sql`)
- **`.github/workflows/`** — `build-android.yml`, `release-desktop.yml`

## Conventions

- TypeScript is strict (`tsconfig.json`), scoped to `src` and `vite.config.ts`; backend and desktop scripts are plain JS (`.mjs` / `.cjs`).
- Do not commit secrets from `.env` or runtime session/profile artifacts in `data/`.
- Run `npm.cmd run typecheck` and `npm.cmd run build:web` after frontend changes.
- Frontend uses `__APP_VERSION__` injected from `package.json` by `vite.config.ts`.
- **Releases & Auto-Updates:** Do NOT manually kill or reinstall the local `.exe`. Always bump version in `package.json` and `mobile/android/app/build.gradle`, commit, create an annotated tag `git tag -a vX.Y.Z -m "vX.Y.Z"`, and push explicitly `git push origin main vX.Y.Z` (never bare lightweight tag + `--follow-tags`, which silently skips lightweight tags) so GitHub Actions builds and publishes both `.exe` (`latest.yml` for `electron-updater`) and `.apk` to GitHub Releases, and Vercel auto-updates Android OTA.
