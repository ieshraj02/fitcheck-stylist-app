# FITMIND — Your Personal AI Stylist

A local-first wardrobe and outfit-recommendation app. You photograph your clothes, FITMIND organises them, reads their colours, and styles complete outfits **using only what you own**. It works fully offline. **Gemini is optional, off by default, and can be removed.**

## Run it on your PC — and use it on your phone

1. Install **Node.js 22 or newer** from https://nodejs.org.
2. Start FITMIND:
   - **Windows:** double-click **`Start FITMIND.bat`**. If the firewall asks, allow **Private networks** so your phone can connect.
   - **macOS:** double-click **`Start FITMIND.command`** (or run `./start-fitmind.sh`).
   - **Linux / any terminal:** `npm start`

   The first run installs and builds automatically (about a minute).
3. On the PC, open **http://localhost:8787**.
4. On your phone, connect to the **same Wi-Fi** and scan the **QR code** shown in the terminal, or in the app under **Settings → Use on your phone**. The code works once, for 10 minutes; press Enter in the terminal for a new one.
5. The phone then offers two options:
   - **Install the Android app** (recommended): the PC serves `FITMIND.apk` directly. Open the app, tap **Connect to your PC**, and scan the same QR code.
   - **Use it in the browser:** the first time, the phone warns that the connection "isn't private". That warning is about your PC's own certificate, so continue.

Your PC is now the server: your wardrobe, photos and API key live on the PC and on your phone, and nowhere else. The phone works offline too, and syncs whenever it's on the same Wi-Fi as the PC.

### How the connection stays private

| | |
|---|---|
| **Encrypted on Wi-Fi** | Phones reach the PC only over HTTPS (port 8443). The PC's own browser uses `http://localhost:8787`, which is bound to the loopback interface and isn't reachable from the network. |
| **Your PC, and only your PC** | The PC makes its own certificate. The QR code carries a fingerprint of the certificate's public key, and the Android app trusts exactly that key and nothing else (native pinning in `android/app/src/main/java/.../PinnedWebViewClient.java`). The key is kept when the PC's Wi-Fi address changes, so phones stay trusted. |
| **No passwords on the network** | Pairing uses a one-time, 10-minute code from the QR. The phone receives a device token, which the PC stores only as a hash. Attempts are rate-limited. Devices are listed in **Settings → Use on your phone**, and *Disconnect* revokes one instantly. Phones unseen for a year are removed automatically. |
| **Nobody else on the Wi-Fi gets in** | In PC mode, accounts can't be created or guessed from the network. Requests for unknown host names are refused, which blocks DNS-rebinding attacks. Cross-origin access is allowed only for the Android app's own origin. |
| **Secrets stay secret** | Your Gemini API key is encrypted on the PC (AES-256-GCM) and never sent to a phone or browser. Data files are created with owner-only permissions. |
| **Phone app hardening** | Release-signed and not debuggable. Android backups and device-to-device transfer are disabled, so the wardrobe and token never leave the phone that way. Cleartext HTTP is blocked, and WebView debugging is off. |
| **Free internet use, minimal sharing** | Weather calls send coordinates rounded to about 1 km. Gemini, if you enable it, receives only what each request needs, after you consent. No analytics, no ads, no trackers. |

### Automatic clean-up

Cache that is no longer useful is deleted automatically. Your wardrobe, outfits and history are never touched.

- **On the phone or browser** (daily, when idle, or **Settings → Storage → Clean up now**): photos nothing refers to any more (with a grace period for photos you're still reviewing), cached AI answers older than 30 days (capped at 300), deletion markers that have already synced, orphaned upload-queue entries, and stale forecasts. The app also asks the browser to treat your wardrobe as persistent storage.
- **On the PC** (at start and every 6 hours): expired logins and pairing codes, AI cache older than 30 days, photos no longer used by any item (after 7 days), stray upload files, old deletion markers (90 days), long-unused devices, and a weekly database compaction.

### Build the Android app

The PC serves `dist-android/FITMIND.apk` to phones from the QR page. To build it yourself, you need the JDK 21 and the Android SDK (`ANDROID_HOME`):

```
npm run android:build        # → dist-android/FITMIND.apk (release-signed)
```

The first build creates your signing key in `android/keystore/`. It is git-ignored; **back it up**, because updates must be signed with the same key. Or push a tag such as `v1.0.0`: `.github/workflows/android.yml` builds the APK and attaches it to a GitHub Release that anyone can download. Add the four `FITMIND_KEYSTORE_*` secrets so every release uses the same key.

To install the APK, the phone must allow "Install unknown apps" for the browser or file manager it was opened from. Android asks the first time.

### Developer commands

```
npm start                    # build if needed, run the PC server (QR in the terminal)
npm run dev                  # Vite on :5173 + API with hot reload
npm test                     # engine unit tests + server integration tests
FITMIND_MODE=cloud npm run serve   # single HTTP listener with email accounts, for hosting behind HTTPS
```

Requires Node ≥ 22.5. The server uses the built-in `node:sqlite` driver, so there are no native modules to compile. On a new device, tap **Explore with a sample wardrobe** to try every feature with 27 illustrated pieces.

---

## Highlights

**"What should I wear today?"** Pick a mood (Relaxed, Attractive, Sophisticated, Professional, Approachable, Mysterious, Masculine, Fashion-forward or *Surprise me*) and FITMIND shows one complete look from your wardrobe.
- Don't like it? Tap **Show me another**, or swipe, and it keeps coming up with new looks for as long as you like. It never repeats a look and rotates the main pieces so each one feels different.
- **Tell it why:** *Too formal · Too casual · Too warm · Too cold · Too much · Too boring · Not this colour · Not this piece*. The next look honours all of it and says what changed ("Built without the piece you skipped"). Your requests show as removable chips.
- **Wear this** logs the outfit, adds it to today's calendar, and teaches your style profile.
- It never serves a look the stylist would warn about (shorts in autumn, suede in the rain) while better options exist. When every good combination has been shown, it says so plainly instead of padding with weak suggestions.

**Photo studio: from phone snapshot to catalogue image.** Take photos in the in-app camera (framing guide, many shots in a row) or pick several from the gallery. Each photo is then:
- **Colour-corrected:** a warm-lamp cast on a white wall is neutralised. Wood floors and coloured sheets are recognised as real colour and left alone.
- **Cut out:** shadows count as background, lighting gradients are modelled, and textured floors such as wood grain or rugs get their own colour-model method. The cleanest of several strategies is picked automatically, and the edges are refined to remove halos.
- **Re-framed:** placed on a consistent ivory canvas, centred, with a soft shadow. Every piece looks like it belongs to the same catalogue.
- **Touch up:** *tap to remove* a leftover patch of floor or shadow, *tap to keep* a part that was missed, brush erase/restore, undo, rotate, reset, or keep the original background. Preview shows exactly what will be saved.
- All of this runs on the device, in a Web Worker so the app stays responsive. Existing items can be re-edited at any time from their original photo.

**Identification you can correct in one tap, or by typing.**
- Each new piece gets its top guesses as chips ("T-shirt · Sweatshirt · Knit · Polo"), with an amber "not sure" prompt when confidence is low.
- **Type what it is:** "navy wool overcoat from COS" or "Levi's light wash jeans" sets type, category, colours, material, pattern, fit and brand, and shows what it understood before applying. It covers about 160 everyday garment phrases and 70 brands, with suggestions as you type.
- **It learns from you.** Every piece you confirm stores a silhouette and texture fingerprint. New photos are matched against *your own* labelled clothes first ("Matched to your Navy polo shirt"), so corrections stick.

**Weather from your location, cross-checked.**
- **Two sources:** FITMIND checks two independent free forecasts and compares them: Open-Meteo, called straight from the device, and MET Norway (the Norwegian national weather service), called through your FITMIND server because its terms require an app User-Agent. You see "2 sources agree", or "Sources differ by 7°", in which case the average is used and layers are suggested. If one service is down, the other is enough.
- **Place name:** your coordinates are turned into a place name ("Shoreditch, London") via OpenStreetMap, so you can see at a glance that the weather is for where you actually are.
- **Dressing for the day:** outfits are planned for the hours ahead, not just this moment, using the day's high and low, rain chance, and the morning-to-afternoon swing ("It goes from 6° to 16° today — the bomber comes off when it warms up").
- **Asking first, never by surprise:** FITMIND explains why it wants your location before the browser prompt appears, and recommends **"Allow on every visit"** (iPhone: **"While Using the App"**) so the weather can update every morning without asking.
- **If you chose "Allow this time":** the browser asks again next visit. FITMIND notices and shows a gentle, dismissible reminder, and keeps using your last known position meanwhile.
- **If location is blocked:** step-by-step instructions for your browser or phone, with city search and manual entry as alternatives.
- **Privacy:** coordinates are rounded to about 1 km before leaving the device, and nothing about you is sent to the weather services.

## What's in it

| Area | Highlights |
|---|---|
| **Digital wardrobe** | In-app multi-shot camera and gallery batch upload, followed by a review queue (*Save all*). The photo studio described above. Recognition of category, type, colours, pattern (including wide stripes and checks), material, fit, style and season, each with a confidence level. Every field is editable. Search, filters (colour family, season, style, favourites), five sort orders, statistics. |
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
    forecast.ts      Normalise Open-Meteo + MET Norway, cross-check, day-ahead dressing temperature
    identify.ts      Free-text description parser, typing suggestions, personal nearest-neighbour learning
    catalog.ts       58 garment types with formality, warmth, structure and aesthetics
    engine/          features → evaluate (scoring + reasons) → generate (beam search) → insights
                     today.ts — the endless, feedback-steered "What should I wear today?" session
    personal.ts      Colour analysis, profile learning, style challenges
    guide.ts         Local fashion-guide intent parser and answers
    sample.ts        Illustrated sample wardrobe (SVG drawn in code)
  data/            IndexedDB store, image store (SHA-256 addressed), sync, weather + location permission,
                   studio.ts + vision.worker.ts — photo pipeline and product rendering
  ai/              The ONLY Gemini-aware code (gate, consent, cache, fallback)
  features/        Screens        ui/  Shared components
server/            node:http + node:sqlite — pairing & device tokens, sync, images, Gemini proxy,
                   weather/place proxy, LAN HTTPS + QR (local.mjs), clean-up (maintenance.mjs), static PWA
android/           Capacitor Android app: certificate pinning, hardened manifest, icons
scripts/           start.mjs (one-command start), build-apk.mjs, android-assets.cjs
e2e/               Playwright journeys (sync/Gemini/offline, realistic photos, today, weather) + mock Gemini/weather endpoints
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

- **On-device recognition is heuristic.** It works from silhouette, texture and colour, so colour extraction is accurate but garment type can be wrong for unusual items. It shows its confidence, offers one-tap alternatives, accepts typed descriptions, and learns from your corrections. Gemini can enhance recognition per item.
- **Background removal** handles plain, gradient-lit and textured (wood, rug) surfaces, and soft shadows. A light-grey garment next to a strong shadow on a white surface is genuinely ambiguous by colour alone. In that case the garment is always kept whole and the shadow is left for one tap in Touch up. Very busy backgrounds (patterned duvets, clutter) still need touch-up or the "keep original background" option.
- **Wi-Fi-only** depends on the browser reporting the connection type. Most desktop browsers don't, so it can only block when mobile data or data-saver is reported.
- **Weather** is fetched only after you choose to share your location or pick a city. Manual entry works offline. Operators should set `FITMIND_CONTACT` (a website or ops email) so the server's User-Agent identifies the deployment to MET Norway and OpenStreetMap as their terms ask. The server follows their caching and rate-limit rules: it honours MET's `Expires` header and makes at most 1 Nominatim request per second, with 7-day caching. The data is CC BY 4.0 (Open-Meteo, MET Norway) and ODbL (OpenStreetMap), and the app shows the attribution.
- **Location permission** wording varies by browser. "Allow this time" is detected on the *next* visit, because browsers don't report it at the moment you choose it.
- **Selfie colour analysis** is approximate (lighting matters). The questionnaire carries most of the weight.
