# FITMIND — Your Personal AI Stylist

A local-first wardrobe and outfit-recommendation app. You photograph your clothes, FITMIND organises them, reads their colours, and styles complete outfits **using only what you own**. It works fully offline. **Gemini is optional, off by default, and can be removed.**

```
npm install
npm run build && npm start        # http://localhost:8787  (production: API + PWA)
npm run dev                        # Vite on :5173 + API on :8787 with hot reload
npm test                           # engine unit tests + server integration tests
```

Requires Node ≥ 22.5. The server uses the built-in `node:sqlite` driver, so there are no native modules to compile and **no runtime npm dependencies on the server**. On a new device, tap **Explore with a sample wardrobe** to try every feature with 27 illustrated pieces.

---

## What's in it

| Area | Highlights |
|---|---|
| **Digital wardrobe** | Camera and gallery upload (multi-select). Background removal into clean product-style images. Recognition of category, type, colours, pattern, material, fit, style and season, each with a confidence level and a "please check" prompt when confidence is low. Every field is editable. Search, filters (colour family, season, style, favourites), five sort orders, statistics. |
| **Outfit generator** | **Safe / Elevated / Experimental** looks for 10 occasions × 8 "how I want to look" moods, adjusted for weather and season. The engine scores colour harmony, value contrast, pattern discipline, silhouette and fit balance, formality coherence (including a "weakest link" rule, so no T-shirt at a wedding), footwear, leather matching, warmth and rain. Each look comes with plain-language reasons. Tap any piece to swap only that piece; repeated taps cycle through the alternatives. |
| **Colour studio** | Interactive colour wheel with complementary, analogous, monochromatic, triadic, split and neutral palettes. All palettes use HEX codes and copy on tap. Warm vs cool, light vs dark contrast, and four seasonal palettes. Per-item best matches drawn from your own wardrobe, plus colours that are difficult to pair. A **personal colour profile** built from a questionnaire and an optional selfie (analysed on-device and never stored). |
| **Style profile** | A 7-step onboarding covering aesthetics, colours, fit, mood, inspirations, lifestyle, budget and how experimental you want to be. Every like, save, wear and dislike re-weights the profile, and weekly snapshots feed **Style Evolution**. |
| **Calendar** | Weekly planner, events, a suggestion for tomorrow (uses the forecast), detection of outfits repeated within 10 days, "wore it" tracking, saved outfits, and a **packing planner** (capsule-based, day by day, with a checklist). |
| **Fashion guide** | Chat that answers "does X match Y", "what shoes", "how do I style X", "what goes with olive", "make it look more expensive" and "what am I missing" from your real wardrobe. Upload an outfit photo for feedback. |
| **Wardrobe intelligence** | Most and least worn, cost per wear, most versatile pieces, your actual colour combinations, missing essentials, combinations you've never tried, and a 0–100 **versatility score**. |
| **Smart shopping** | Simulates adding each of 17 staples and counts the new outfits it would create. Example: *"Adding a mid-wash denim jacket could create 39 additional outfit combinations."* Price ranges follow your budget. No shop links. |
| **Creative tools** | Outfit DNA, Style Evolution, One Item Five Looks, Closet Remix, Colour Match Camera, Outfit Battle, daily and weekly Style Challenges, Capsule Wardrobe, Weather Intelligence, and Outfit Score (colour, proportion, occasion, weather, versatility and personal fit, scored separately). |

## Architecture

```
client/src/
  core/            Pure TypeScript, no DOM, unit-tested — the local "AI"
    color.ts         OKLab/OKLCh colour science, naming, harmony, palettes, seasons
    vision.ts        Background segmentation, k-means dominant colours, shape/texture features
    recognize.ts     Garment recognition from silhouette + texture + colour + filename hints
    catalog.ts       58 garment types with formality, warmth, structure and aesthetics
    engine/          features → evaluate (scoring + reasons) → generate (beam search) → insights
    personal.ts      Colour analysis, profile learning, style challenges
    guide.ts         Local fashion-guide intent parser and answers
    sample.ts        Illustrated sample wardrobe (SVG drawn in code)
  data/            IndexedDB store, image store (SHA-256 addressed), sync, weather
  ai/              The ONLY Gemini-aware code (gate, consent, cache, fallback)
  features/        Screens        ui/  Shared components
server/            node:http + node:sqlite — auth, sync, images, Gemini proxy, static PWA
e2e/               Playwright journeys + a mock Gemini endpoint
```

**Local-first data flow.** Every write goes to IndexedDB first, then to an outbox, and is broadcast to other open tabs. Signing in is optional. Once signed in, a background sync pushes the outbox and pulls changes by cursor whenever the app comes online, regains focus, or a minute passes.

**Conflict resolution** has three parts:
- **Records:** last-writer-wins on `updatedAt`, with ties broken by `deviceId`, so every device converges on the same value.
- **Deletions:** tombstones, which sync like any other edit.
- **Wear history:** append-only events, so wears logged on two devices add up instead of overwriting each other. Images are content-addressed and cannot conflict.

**Offline.** A service worker precaches the app shell, fonts and icons. Data never passes through it. Wardrobe, generation, palettes, guide, calendar and insights all work with no network.

## Gemini (optional)

Gemini lives under **Settings → AI & Intelligence → Gemini Integration**. From there you can:
- enable or disable it
- paste your own key (link to [Google AI Studio](https://aistudio.google.com/apikey))
- test the connection (lists models, uses no tokens)
- see connection status
- see usage for today and this month (requests and tokens)
- choose a model from your key's list
- remove the key
- set a daily request limit
- restrict it to Wi-Fi
- choose whether to be asked before each use
- turn on **Local-only mode**
- clear cached results

**Key handling:**
- The key is sent once to your FITMIND server, stored with AES-256-GCM encryption, and used only server-side through the `x-goog-api-key` header.
- It is never returned to the client, written to browser storage, or included in the bundle. The e2e test checks the DOM and IndexedDB for it.
- The encryption master key comes from `FITMIND_SECRET` (64 hex characters) or is generated once into `data/secret.key` with mode 0600.

**Cost and consent:**
- Nothing is called in the background.
- Photos always require consent and are sent one at a time, resized.
- Text requests send a plain list of the wardrobe (names, types, colours), never photos.
- Results are cached on both the client and the server, so the same request is never paid for twice.
- The daily limit is enforced server-side.

**Fallback.** If Gemini is disabled, unconfigured, offline, out of quota, over the daily limit, erroring or declined, the on-device result is shown with a short note. No screen depends on Gemini. On-device results are labelled **On-device** and Gemini results **✦ Gemini**.

**Removing it.** Delete `client/src/ai/` and `server/gemini.mjs` and the `/ai/` routes in `server/app.mjs`. The `ask()` and `generateDirections()` paths do not depend on them.

## Security notes

- Passwords are hashed with scrypt and compared in constant time.
- Sessions use random 256-bit tokens, stored hashed, in an `HttpOnly; SameSite=Strict` cookie (`Secure` when `NODE_ENV=production`).
- State-changing requests require an `X-FitMind` header.
- Login and sign-up are rate-limited.
- A strict CSP is applied, the app cannot be framed, and `nosniff` is set.
- Uploaded images are hash-verified, private to their owner, and SVGs are served sandboxed.
- Run behind HTTPS in production (camera access and service workers require it outside localhost).

## Honest limitations

- **On-device recognition is heuristic.** It works from silhouette, texture and colour, so colour extraction is accurate but garment type can be wrong on busy backgrounds or unusual items. It always shows its confidence, and you can correct anything. Gemini can enhance recognition per item.
- **Background removal** expects a fairly plain background. There is a toggle to keep the original photo.
- **Wi-Fi-only** depends on the browser reporting the connection type. Most desktop browsers don't, so it can only block when mobile data or data-saver is reported.
- **Weather** uses Open-Meteo (free, keyless) only after you choose a location. Manual entry works offline.
- **Selfie colour analysis** is approximate (lighting matters). The questionnaire carries most of the weight.
