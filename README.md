<p align="center">
  <img src="media/banner.png" alt="Pocket Luna — 100% Offline 2.5D AI Companion" width="100%" />
</p>

# Pocket Luna

A **100% offline, mobile-first, privacy-first** web app to chat with an animated 2.5D anime AI companion directly in your browser (WebGPU/WASM).

## Preview

<table>
  <tr>
    <td width="68%" align="center">
      <img src="media/screenshot-desktop.webp" alt="Pocket Luna desktop view" width="100%" />
      <br /><sub><b>Desktop</b> — 2.5D live stage + offline Gemma 4 chat</sub>
    </td>
    <td width="32%" align="center">
      <img src="media/screenshot-mobile.webp" alt="Pocket Luna mobile view" width="100%" />
      <br /><sub><b>Mobile</b> — mobile-first layout &amp; 2.5D rig</sub>
    </td>
  </tr>
</table>

## Privacy Guarantee
- **Everything stays on your device** (`IndexedDB` via Dexie, `localStorage`, `OPFS`, and `Cache API`).
- **Zero servers, zero accounts, zero analytics, zero tracking**.
- You can **export** the full app state or memory bank as readable JSON, **import** a backup, or **wipe everything in one tap**.
- **Optional internal keyboard** (`Settings → Privacy → Tastiera interna per la chat`): an on-screen keyboard built into the app for the message field only, with IT/EN/JA layouts. On mobile it replaces the system keyboard entirely (`inputMode="none"`), so the OS IME never sees your messages. It is **disabled by default**, does not affect the physical keyboard on desktop, and — like every other switch here — does **not** protect against a compromised device, screenshots, or screen recordings.

## Architecture
- **UI**: Preact + Vite + mobile-first CSS (automatic light/dark theme, **auto-detected IT / EN / JA** with English fallback and in-app language switcher, normal and in-RAM anonymous chat, lazy-loaded modals and character assets, chat pagination), plus an optional **lazily-loaded custom mobile-first internal chat keyboard** (zero dependencies, code-split, IT/EN/JA layouts with quick accents, press-preview, slide-to-correct, and long-press alternates) that can replace the system keyboard on the message field.
- **Local Multimodal LLM**: `@huggingface/transformers` v4.3.2 (`onnx-community/gemma-4-E2B-it-ONNX` `q4f16` default ~3.38 GB, or `onnx-community/gemma-4-E2B-it-qat-mobile-ONNX` `q2f16` ~2.57 GB in Advanced settings for lower-RAM devices) in a dedicated Web Worker with OPFS caching (`models-cache`), **serialized 1-session-at-a-time ONNX loading** (`src/ai/sessionLoadCoordinator.ts`) to cut mobile peak RAM in half, zero-copy `Transferable` handoffs, up to **10 attached photos** per message with multi-turn visual memory, and **preserved KV-cache** across turns. Uses official Gemma 4 sampling (`temperature: 1.0, top_k: 64, top_p: 0.95`).
- **GPU Load Governor (`src/utils/gpuGovernor.ts`)**: coordinates WebGL2 and WebGPU to prevent mobile crashes and GPU spikes (deferred WebGL2 mount during ONNX load/compile, lightweight 18 FPS `eco` mode during inference so the companion stays alive, post-generation cooldown, suspended background AI tasks when hidden, and **configurable background auto-sleep** defaulting to `60s` on mobile to free WebGPU/ONNX RAM with instant wake-on-demand).
- **4-Level Context Engine (`src/ai/context/`)**:
  - `L0`: System prompt + language directive + local date/time + visual presence/scene/weather + bond tier (never truncated)
  - `L1`: Structured Memory Bank (off by default, toggleable in Settings)
  - `L2`: Background Rolling Summary with periodic anti-drift rebuild
  - `L3`: Recent message window trimmed cleanly on user turn boundaries
- **2.5D Character Engine (`src/character/`)**: `@ikijs/engine` + `@ikijs/format` (MIT) with built-in **Luna** in lightweight WebP format, 16 facial expressions, lip-sync, gaze tracking, hair physics, **8 scenes** (Café, Room, Sakura, Beach, Library, Rooftop, Italian Pizzeria, Neutral), dynamic lighting, **CSS weather** (rain/snow), **procedural ambient audio** via Web Audio API (0 KB MP3s), and a **bond progression** system. Automatic folder-based character roster (`public/characters/<slug>/`) with Python 2.5D rig generator in `scripts/generate_iki_character.py` (see [docs/ANIME-CHARACTER-WORKFLOW.md](docs/ANIME-CHARACTER-WORKFLOW.md)).
- **Modular Intent Substrate (`src/ai/intents/`)**: extensible registry (with a discreet top-right quick-actions guide and tap-to-try examples) for in-chat selfies, scene/lighting/weather switching, ambient sounds, **background music playback**, exact date/time, focus timer/Pomodoro with audio chime, **interactive Tic-Tac-Toe (`❌⭕`)**, fair mini-games (dice, coin flip, picker, rock-paper-scissors), expressions, explicit memory, voice mode control, and goodnight/auto-sleep.
- **Voice (`src/ai/tts.ts`, `src/audio/waveform.ts`, `src/components/VoiceRecorder.tsx`)**:
  - **Voice input**: microphone recording with DSP (`echoCancellation`, `noiseSuppression`, `autoGainControl`), DC-offset removal, silence trimming, and safe normalization; **transcribe-first (greedy ASR) → text reply** pipeline (with automatic fallback to direct audio if transcription is empty) to preserve full reply quality and KV-cache.
  - **Voice output**: local `WebSpeechTtsEngine` with automatic best system voice selection (Neural/Natural/Online for IT/EN/JA) rendered in WhatsApp/Telegram-style `AudioBubble`s with collapsible transcripts.
- **Music Pack (`src/audio/musicPlayer.ts`, `src/audio/audioBus.ts`)**: optional **Ogg Opus** background music (AI-generated with Treblo — see [Music Credits](#music-credits)). One track ships inside the app shell (`public/music/tears-in-the-rain.opus`, precached by the service worker, always available offline); the other four are downloaded **on demand** into the Cache API and served from the same host under `/music/optional/`. Streaming player (no full-file decode, flat memory on mobile) with **crossfade**, shuffle, repeat, volume, a compact mini-player over the stage, voice intents (`"metti della musica"`, `"prossima canzone"`, `"metti Tears in the Rain"`) and a music section in Settings. Ambient sound, music and Luna's voice all run on a **single shared Web Audio bus**, so the music is **automatically ducked** whenever she speaks and the whole graph is suspended when the tab is hidden.

## External API Mode (OpenAI, Ollama & LM Studio)
By default Pocket Luna runs **100% locally in your browser** using Gemma 4 ONNX, with zero external calls. If you prefer to offload inference to a larger model or free device RAM, open **Settings → Model** and switch to **External API**:

- **Supported providers**: any OpenAI-compatible endpoint (`/v1/chat/completions` + `/v1/models`), with built-in presets for **Ollama** (local), **LM Studio** (local), **OpenAI** (cloud, paid API key), and **Custom**.
- **Built-in connection test**: tap **Test connection** to verify reachability, measure latency, and auto-populate the model picker from `/v1/models`.
- **Zero server prompt setup**: Pocket Luna automatically sends the active character's system prompt, Memory Bank, rolling summary, and emotion directives on every turn — personality, 2.5D expressions, selfies, and mini-games work the same as in offline mode.
- **Privacy & compatibility**: API keys are stored in a dedicated `localStorage` slot on your device and are **never exported** in JSON backups. Image attachments and voice message recording are disabled while in API mode.

### Connecting from your phone to LM Studio / Ollama on your PC (LAN)
1. **Find your PC's real LAN IP** (same Wi-Fi network as your phone): run `ipconfig` on Windows (or `ip a` / `ifconfig` on Linux/macOS) and copy the **IPv4 Address** of your active Wi-Fi or Ethernet adapter (e.g. `192.168.1.29` — skip virtual adapters like VirtualBox `192.168.56.1`).
2. **Enable LAN & CORS on the server**:
   - **LM Studio**: open the **Developer** tab → **Server Settings**, enable **Serve on Local Network** and **Enable CORS**, then start the server (allow its port, e.g. `1234` or `8080`, in Windows Firewall for Private networks).
   - **Ollama**: start Ollama with `OLLAMA_HOST=0.0.0.0` and `OLLAMA_ORIGINS=*`.
3. **Allow Local Network Access in the mobile browser**: on Chrome/Android, grant the **"Use nearby devices" / Local Network Access** permission (*"Usa dispositivi nelle vicinanze"*) for the site so the browser is allowed to reach your PC on the local network.
4. Enter `http://<PC-LAN-IP>:<PORT>/v1` in **Settings → Model**, tap **Test connection**, pick your model, and tap **Apply & use API**.

## Adding a Custom `.iki` Character
1. Open the **Character** panel (tap the character name in the top-left corner).
2. Use **Load `.iki` file** to import a `@ikijs/format`-compliant model. **Create character from image (Auto-Rig)** is a lightweight preview (one static layer, 3 expressions) — for the full 2.5D rig use the Python pipeline below.
3. To add a new built-in 2.5D character to the app roster (zero TypeScript changes required), install the Python dependencies (`python -m pip install -r scripts/requirements.txt`), run [`scripts/generate_iki_character.py`](scripts/generate_iki_character.py) with `--write-manifest`, or simply hand [`docs/ANIME-CHARACTER-WORKFLOW.md`](docs/ANIME-CHARACTER-WORKFLOW.md) to your favorite LLM / coding agent.

## Development & Verification
```bash
npm install
npm run dev        # Start local dev server
npm run typecheck  # TypeScript check
npm test           # Unit & integration tests (Vitest)
npm run build      # Production static build in dist/
```

## Static Hosting
The `dist/` bundle is 100% static and works on GitHub Pages, Netlify, Cloudflare Pages, Codeberg Pages, or any HTTPS static host with no cookies or injected scripts.

### Quick test deploy on Surge.sh
```bash
npm run build && npx surge dist <your-test-name>.surge.sh
```
Reusing the same subdomain preserves the OPFS model cache and IndexedDB data across deploys. Always open the URL over **HTTPS** (`https://<your-test-name>.surge.sh`)—HTTPS is required for WebGPU, OPFS, microphone access, and Service Workers.

## Credits & Built With
Pocket Luna is made possible by these open-source projects and models:
- **[Gemma 4](https://ai.google.dev/gemma)** by Google, with ONNX WebGPU/WASM builds by **[onnx-community](https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX)** on Hugging Face
- **[Transformers.js](https://github.com/huggingface/transformers.js)** (`@huggingface/transformers`) & **[ONNX Runtime Web](https://onnxruntime.ai/)** for 100% client-side multimodal inference
- **[iki](https://www.npmjs.com/package/@ikijs/engine)** (`@ikijs/engine` & `@ikijs/format`) for WebGL2 2.5D character rigging, expressions, and physics
- **[Preact](https://preactjs.com/)**, **[Vite](https://vite.dev/)**, and **[Dexie.js](https://dexie.org/)** for the lightweight mobile-first UI and local IndexedDB persistence
- **[Treblo](https://treblo.com)** for the AI-generated background music pack (see [Music Credits](#music-credits))

## Music Credits

The optional background music shipped in [`media/`](media/) was **generated with [Treblo](https://treblo.com)** (Sonauto, Inc.) and is redistributed here under the output clause of the [Treblo Terms of Service](https://treblo.com/tos) (§8 — OUTPUT):

> "You own any right, title, or interest that may exist in the musical and/or audio content that You generate using the Services ('Outputs'). We hereby assign to You all our right, title, and interest, if any, in and to Your Outputs. […] The restrictions on commercial use of the Services elsewhere in these Legal Terms do not limit Your use of Your Outputs."

In practice: Treblo places **no usage restrictions** on the tracks you generate and charges no royalties, but **you remain solely responsible** for the outputs and for how you use them — Treblo makes no warranty about their copyrightability or legality. The tracks are credited to Treblo, are not presented as the work of any identifiable artist, and keep their original titles.

| Track | Ogg Opus 64 kbps | Ogg Opus 48 kbps |
|---|---|---|
| After the Storm | [Opus](media/music-opus/after-the-storm.opus) | [Opus](media/music-opus-48/after-the-storm.opus) |
| Glass Bells in the Rain | [Opus](media/music-opus/glass-bells-in-the-rain.opus) | [Opus](media/music-opus-48/glass-bells-in-the-rain.opus) |
| Tears in the Rain | [Opus](media/music-opus/tears-in-the-rain.opus) | [Opus](media/music-opus-48/tears-in-the-rain.opus) |
| Tender Echoes | [Opus](media/music-opus/tender-echoes.opus) | [Opus](media/music-opus-48/tender-echoes.opus) |
| Unspoken | [Opus](media/music-opus/unspoken.opus) | [Opus](media/music-opus-48/unspoken.opus) |

- `media/music-opus/` — transcoded to **Ogg Opus 64 kbps VBR** (7.1 MB total, −78 % vs. the MP3 exports from Treblo), loudness-normalized to **−14 LUFS** with true peak ≤ −0.07 dBFS so the tracks can be mixed under the companion voice without surprises. Measured SNR against the originals: 21.6 dB average — inaudible for background use.
- `media/music-opus-48/` — same tracks at **48 kbps** (5.3 MB total, −84 %), true peak ≤ −0.13 dBFS, SNR 20.4 dB average, if you need the absolute minimum footprint.

Only the optimized Ogg Opus files are redistributed here: the original MP3 exports are not shipped, to keep the repository footprint minimal. The tracks remain downloadable from your own Treblo account, where they were generated.

The app's built-in **ambient audio stays fully procedural** (Web Audio API, 0 KB of assets); the Treblo pack is an optional add-on, never required at runtime. Inside the app, *"Tears in the Rain"* is bundled and precached by the service worker, while the other four are downloaded on demand into the Cache API.

> Music in the promo videos: *"Tears in the Rain"* — generated with [Treblo](https://treblo.com).

## License
Source code is released under the **[MIT License](LICENSE)** (compatible with all MIT / Apache-2.0 dependencies). **Gemma 4** model weights are not included in this repository; they are downloaded directly by the user's browser from Hugging Face and remain subject to Google's Gemma License terms.

## Disclaimer
Software is provided "as-is" without warranties. This AI companion does not replace medical, psychological, legal, or financial advice.
