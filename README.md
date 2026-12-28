# Pinora

**Save it. Keep it. Find it.** A personal visual bookmark and second brain for links, images, videos, files, notes and tasks — so the things you save never get lost in a chat with yourself again.

## Start and check

```sh
bun install
bun run dev       # Vite + local Worker preview
bun run typecheck # client, shared and worker TypeScript
bun run build     # production client + Worker bundle
bun test          # existing Worker API tests
```

## What is included

- Lavender glassmorphism UI (`#7C3AED` / `#EDE9FE`) with Inter + Noto Sans Thai.
- Sidebar with **+ New Board**, Home / My Boards / Archive / Trash, and Quick Filters with live item counts.
- Global search in the top bar. Press **Ctrl + K** to focus it; results update as you type.
- Welcome hero with the active board count, LocalStorage usage and completed-task progress.
- Masonry board cards with photo collages, category, item count, progress bar and a checklist you can tick directly on the card.
- **Add New Card** quick-save panel. Drop files or links, paste an image, or type/paste a link or note. Images are resized in the browser before they are saved.
- Board detail drawer for adding/removing items, ticking tasks, editing, archiving, restoring and deleting boards.
- Six realistic starter boards with 58 items, including 22 tasks. Everything is editable, searchable and persistent.
- Responsive layout with an off-canvas sidebar, scrollable filter chips and full-width cards on mobile.

## Data and moving to a hosted backend

State lives in `localStorage` under the key `pinora:v1`. The data model is in `src/shared/types.ts` (`PinoraState` → `boards` → `items`). The starter boards are created by `src/client/data/mock.ts` on first load.

All reads and writes go through the small `PinoraRepository` boundary in `src/client/lib/storage.ts`. To connect Supabase or Firebase, replace `localPinoraRepository` with an async repository that loads and saves the same `PinoraState` shape (one document per owner, or separate `boards` and `items` tables). UI components do not need to change.

Uploaded images are compressed to a maximum side of 1100 px as JPEG before storage. LocalStorage is about 5 MB; the UI shows usage and reports a clear error if the quota is exceeded.

## Project map

| Path | Purpose |
| --- | --- |
| `src/client/App.tsx` | App state, persistence, search/filtering, board and trash actions |
| `src/client/components/` | Sidebar, TopBar, Hero, BoardCard, AddCard, BoardDrawer, modals |
| `src/client/data/mock.ts` | Starter boards and items |
| `src/client/lib/helpers.ts` | Progress, image compression, text/file parsing, formatting |
| `src/client/lib/storage.ts` | LocalStorage repository and size estimate |
| `src/shared/types.ts` | Shared data model |
| `public/covers/` | Locally stored cover photos (Unsplash) |
| `src/worker/` | Existing Freebuff Worker, auth and D1 notes API, kept intact |

The Worker API from the starter is still present, but Pinora's browser UI stores its own state in LocalStorage as requested. The included backend tests still cover that Worker API.
