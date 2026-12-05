# Pocket Luna

A **100% offline, mobile-first, privacy-first** web app to chat with an animated 2.5D anime AI companion directly in your browser (WebGPU/WASM).

## Privacy Guarantee
- **Everything stays on your device** (`IndexedDB` via Dexie, `localStorage`, `OPFS`, and `Cache API`).
- **Zero servers, zero accounts, zero analytics, zero tracking**.
- You can **export** the full app state or memory bank as readable JSON, **import** a backup, or **wipe everything in one tap**.

## Architecture
- **UI**: Preact + Vite + mobile-first CSS (automatic light/dark theme, **auto-detected IT / EN / JA** with English fallback and in-app language switcher, normal and in-RAM anonymous chat, lazy-loaded modals and character assets, chat pagination).
- **Local Multimodal LLM**: `@huggingface/transformers` v4.3.2 (`onnx-community/gemma-4-E2B-it-ONNX` `q4f16` default ~3.38 GB, or `onnx-community/gemma-4-E2B-it-qat-mobile-ONNX` `q2f16` ~2.57 GB in Advanced settings for lower-RAM devices) in a dedicated Web Worker with OPFS caching (`models-cache`), **serialized 1-session-at-a-time ONNX loading** (`src/ai/sessionLoadCoordinator.ts`) to cut mobile peak RAM in half, zero-copy `Transferable` handoffs, up to **10 attached photos** per message with multi-turn visual memory, and **preserved KV-cache** across turns. Uses official Gemma 4 sampling (`temperature: 1.0, top_k: 64, top_p: 0.95`).
- **GPU Load Governor (`src/utils/gpuGovernor.ts`)**: coordinates WebGL2 and WebGPU to prevent mobile crashes and GPU spikes (deferred WebGL2 mount during ONNX load/compile, lightweight 18 FPS `eco` mode during inference so the companion stays alive, post-generation cooldown, suspended background AI tasks when hidden, and **configurable background auto-sleep** defaulting to `60s` on mobile to free WebGPU/ONNX RAM with instant wake-on-demand).
- **4-Level Context Engine (`src/ai/context/`)**:
  - `L0`: System prompt + language directive + local date/time + visual presence/scene/weather + bond tier (never truncated)
  - `L1`: Structured Memory Bank (off by default, toggleable in Settings)
  - `L2`: Background Rolling Summary with periodic anti-drift rebuild
  - `L3`: Recent message window trimmed cleanly on user turn boundaries
- **2.5D Character Engine (`src/character/`)**: `@ikijs/engine` + `@ikijs/format` (MIT) with built-in **Luna** in lightweight WebP format, 16 facial expressions, lip-sync, gaze tracking, hair physics, **8 scenes** (Café, Room, Sakura, Beach, Library, Rooftop, Italian Pizzeria, Neutral), dynamic lighting, **CSS weather** (rain/snow), **procedural ambient audio** via Web Audio API (0 KB MP3s), and a **bond progression** system. Automatic folder-based character roster (`public/characters/<slug>/`) with Python 2.5D rig generator in `scripts/generate_iki_character.py` (see [docs/ANIME-CHARACTER-WORKFLOW.md](docs/ANIME-CHARACTER-WORKFLOW.md)).
- **Modular Intent Substrate (`src/ai/intents/`)**: extensible registry (with a discreet top-right quick-actions guide and tap-to-try examples) for in-chat selfies, scene/lighting/weather switching, ambient sounds, exact date/time, focus timer/Pomodoro with audio chime, **interactive Tic-Tac-Toe (`❌⭕`)**, fair mini-games (dice, coin flip, picker, rock-paper-scissors), expressions, explicit memory, voice mode control, and goodnight/auto-sleep.
- **Voice (`src/ai/tts.ts`, `src/audio/waveform.ts`, `src/components/VoiceRecorder.tsx`)**:
  - **Voice input**: microphone recording with DSP (`echoCancellation`, `noiseSuppression`, `autoGainControl`), DC-offset removal, silence trimming, and safe normalization; **transcribe-first (greedy ASR) → text reply** pipeline (with automatic fallback to direct audio if transcription is empty) to preserve full reply quality and KV-cache.
  - **Voice output**: local `WebSpeechTtsEngine` with automatic best system voice selection (Neural/Natural/Online for IT/EN/JA) rendered in WhatsApp/Telegram-style `AudioBubble`s with collapsible transcripts.

## Adding a Custom `.iki` Character
1. Open the **Character** panel (tap the character name in the top-left corner).
2. Use **Load `.iki` file** to import a `@ikijs/format`-compliant model, or **Create character from image (Auto-Rig)** to generate an animated `.iki` from a local PNG/JPG/WebP.
3. To add a new built-in 2.5D character to the app roster (zero TypeScript changes required), run [`scripts/generate_iki_character.py`](scripts/generate_iki_character.py) or simply hand [`docs/ANIME-CHARACTER-WORKFLOW.md`](docs/ANIME-CHARACTER-WORKFLOW.md) to your favorite LLM / coding agent.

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

## License
Source code is released under the **[MIT License](LICENSE)** (compatible with all MIT / Apache-2.0 dependencies). **Gemma 4** model weights are not included in this repository; they are downloaded directly by the user's browser from Hugging Face and remain subject to Google's Gemma License terms.

## Disclaimer
Software is provided "as-is" without warranties. This AI companion does not replace medical, psychological, legal, or financial advice.
