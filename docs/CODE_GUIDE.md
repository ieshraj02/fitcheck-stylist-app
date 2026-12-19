# FITMIND code guide

A map of the codebase for anyone reading or changing it. Start here.

## The big picture

```
            ┌──────────── your PC ────────────┐            ┌──── your phone ────┐
 photos ─▶  │ server/  (Node, no framework)   │ ◀─ HTTPS ─▶│ Android / iOS app  │
            │  • stores synced data (SQLite)  │   (pinned) │ or phone browser   │
            │  • pairs phones with a QR code  │            │                    │
            │  • proxies Gemini + weather     │            │  same client/ code │
            │  • serves client/dist           │            │  bundled inside    │
            └─────────────────────────────────┘            └────────────────────┘
                         ▲
                         │ http://localhost (PC only)
                  PC browser / FITMIND.exe window
```

**Everything clever happens on the device** (`client/src/core`). The server only
stores, syncs and relays. That's why the app works offline and the phone app
works without the PC.

## Folders

| Folder | What's inside | Read this first |
|---|---|---|
| `client/src/core/` | The "brain". Pure TypeScript, no React, no browser APIs, so it's easy to test. Colour science, image analysis, outfit engine, fashion guide. | `types.ts`, then `engine/evaluate.ts` |
| `client/src/core/engine/` | Outfit engine: `features` (item → numbers), `evaluate` (score + reasons), `generate` (search), `today` (endless "what should I wear"), `insights` (statistics). | `evaluate.ts` |
| `client/src/data/` | Where data lives and moves: IndexedDB (`idb`, `store`), sync with the PC (`sync`, `api`), photos (`images`, `studio`), weather and location, background workers. | `store.ts` |
| `client/src/features/` | One file per screen (Home, Wardrobe, Today, Style, Palette, …). | `Home.tsx` |
| `client/src/ui/` | Shared building blocks: `kit.tsx` (buttons, router, icons), `Outfit.tsx` (outfit board/card), `PhotoStudio.tsx`, `Camera.tsx`, `Location.tsx`. | `kit.tsx` |
| `client/src/ai/` | The **only** Gemini-aware code. Delete it and the app still works. | `gemini.ts` |
| `server/` | `app.mjs` (routes), `local.mjs` (Wi-Fi HTTPS + QR), `security.mjs`, `gemini.mjs`, `weather.mjs`, `maintenance.mjs` (clean-up), `db.mjs`. | `app.mjs` |
| `android/`, `ios/` | Native app shells (Capacitor). Only certificate pinning is custom code. | `PinnedWebViewClient.java` / `PinnedBridgeViewController.swift` |
| `desktop/` | The Windows `FITMIND.exe` launcher. | `launcher.mjs` |
| `scripts/` | One-command start, APK build, icon generation, desktop build. | `start.mjs` |
| `e2e/` | Browser journeys that drive the real app. | `pairing.cjs` |

## How a tap becomes an outfit

1. **Screen** (`features/Today.tsx`): you pick a mood.
2. **Engine context** (`data/engine.ts → useGenContext`): your wardrobe as precomputed numbers (`Feat`), plus your profile and recent outfits.
3. **Search** (`core/engine/generate.ts → search`): a beam search. Score all top+bottom pairs, keep the best, add shoes, then optional layers. Scores are cached per request, so Safe, Elevated and Experimental share work.
4. **Score** (`core/engine/evaluate.ts`): colour harmony, proportion, occasion, weather and personal fit. Explanations are only written for looks that are actually shown (`explain: true`).
5. **Session** (`core/engine/today.ts → nextLook`): never repeats a look, rotates the main pieces, and applies your feedback. The next look is prepared while you're looking at the current one.

## How a photo becomes a wardrobe item

1. `features/ItemEditor.tsx`: camera or gallery.
2. `data/studio.ts → analysePhoto`: decodes the image, then hands it to `data/vision.worker.ts` (a background thread).
3. In the worker: `core/vision.ts` (colour correction, background removal) and `core/recognize.ts` (category, colours, pattern).
4. `core/identify.ts`: your typed description, plus learning from items you've already labelled.
5. `data/studio.ts → renderProduct`: draws the clean catalogue image. `data/store.ts → saveItem` saves it.

## How data is stored and synced

- **On the device:** IndexedDB (`data/idb.ts`). Every change goes to memory, then the database, then an outbox (`data/store.ts → write`).
- **To the PC:** `data/sync.ts` pushes the outbox and pulls changes by cursor. Conflicts resolve last-writer-wins, with ties broken by device id. Wear history is append-only. Photos are addressed by their SHA-256 hash.
- **Pairing:** a QR code gives a one-time code and the PC's public-key pin. The phone receives a device token, which the PC stores only as a hash (`server/app.mjs → /pair`).

## Keeping it fast (read before changing the engine)

- **Colour maths is cached** (`core/color.ts → cached`). Treat returned objects as read-only.
- **Search scoring skips explanations** (`evaluate(…, { explain: false })`).
- **The outfit index runs in a worker** (`data/engine.worker.ts`). Screens show the last result meanwhile.
- **Secondary screens load on demand** (`App.tsx → screen(...)`).
- **Outfit boards and images are memoised**, so lists don't redraw when one item changes.
- **Measure before and after:** the throttled test in the README's performance section uses a 180-piece wardrobe and a 6× slower CPU.

## Where to change common things

| I want to… | Change |
|---|---|
| Add a garment type | `core/catalog.ts` (`SUBTYPES`) and `core/identify.ts` (`TYPE_WORDS`) |
| Tune what "goes together" | `core/color.ts → harmony`, `core/engine/evaluate.ts` |
| Add an occasion or mood | `core/types.ts` labels, `core/engine/features.ts` (`OCCASIONS`, `MOODS`) |
| Add a screen | a file in `features/`, then a `screen(...)` line and a route in `App.tsx` |
| Change the look and feel | `client/src/styles/app.css` (colours are CSS variables at the top) |
| Add a server endpoint | `server/app.mjs → handleApi`, plus a test in `server/test/` |

## Conventions

- Run `npm run format` before committing. `npm test` runs every unit and server test.
- Comments explain **why**, not what. Each file starts with a short note on its purpose.
- `core/` stays pure: no `window`, no React, no network. That keeps the brain testable and fast.
