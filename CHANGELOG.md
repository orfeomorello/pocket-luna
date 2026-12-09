# Changelog

## Unreleased
- Fixed the chat viewport losing the bottom while a reply is streaming (the "I have to scroll it myself" symptom): the forced scroll on send is no longer dropped when a scroll was already scheduled, a finger released outside the chat no longer leaves the follow disabled, and small upward movements (trackpad twitch / finger tremor) no longer detach it. The bottom zone is now 120 px (`AUTO_SCROLL_REATTACH_PX`) instead of 32 px, and a `MutationObserver` keeps the view on the bottom for any content growth, not only for streamed tokens.
- Replaced the `simple-keyboard` layout with a **custom, zero-dependency, mobile-first internal chat keyboard** (`src/components/InternalKeyboard.tsx`, `src/components/internalKeyboardLayout.ts`), lazily code-split so it is only fetched when actually opened. Includes max 10 keys/row QWERTY (IT/EN/JA) + `?123` / `=\<` symbol layers + Japanese 12-key kana keypad (`゛゜` dakuten/small-kana cycling and multi-tap/slide-to-pick), a 1-tap quick bar (Italian accents `à è é ì ò ù '` / punctuation), enlarged keycap press preview, slide-to-correct & release-to-commit, long-press accent popups, hold-to-repeat backspace, smart auto-capitalization, and double-space-to-period.
- Added the **"Tastiera interna per la chat"** switch under `Settings → Privacy` (`privacyInternalKeyboard`, **disabled by default**). When enabled, the message field uses `inputMode="none"` so the system keyboard never appears on mobile, and the built-in keyboard opens on focus.
- Added the matching IT/EN/JA strings (`input.keyboard*`, `settings.privacy.keyboard*`) and preference-persistence & keyboard-layout tests.

## 0.3.0 — 2026-12-03
- Removed `LiquidAI/LFM3-Omni-2B-ONNX` (`src/ai/lfm3Omni/`) and integrated **`onnx-community/gemma-4-E2B-it-qat-mobile-ONNX`** (default, ~2.57 GB) and **`onnx-community/gemma-4-E2B-it-ONNX`** (Advanced desktop/FP32) via `@huggingface/transformers@4.3.2` (`Gemma4ForConditionalGeneration` + `AutoProcessor`).
- Enabled official Gemma 4 sampling (`temperature: 1.0, top_k: 64, top_p: 0.95`), `enable_thinking: false` for fast direct replies, native audio-in understanding/ASR, and **multi-photo attachments (up to 10 images per message)** with cross-turn visual memory in worker RAM.
- Preserved `WebSpeechTtsEngine` speech-backed `AudioBubble` voice replies, unified `+ Nuova chat ▾` menu (`Normale` / `Anonima`), Memory Bank `OFF` by default, `showTranscripts: false` by default, and OPFS chunked model caching.

## 0.2.0 — 2026-12-03
- Replaced Gemma/Qwen + Whisper + tiny-voca-it with **`LiquidAI/LFM3-Omni-2B-ONNX`** running on `onnxruntime-web/webgpu` (`decoder_q4f16` / `decoder_q4`, `audio_encoder`, `depth_decoder`, `codec_decoder`, `vision_encoder_q8`).
- Added custom LFM3-Omni pipeline modules (`src/ai/lfm3Omni/`): Slaney 16 kHz log-mel extractor (`audioMel.ts`), 24 kHz `irfft1280` iSTFT codec decoder (`audioCodec.ts`), dynamic patchifier (`imagePreprocess.ts`), MaskGIT + greedy/repetition sampling (`sampling.ts`), and OPFS zero-copy `externalData` loader (`fetchCachedOpfsFile`).
- Added image attachment support (📷) in `InputBar` and `MessageBubble` while preserving the existing WhatsApp/Telegram `AudioBubble` + `VoiceRecorder` UX.
- Updated `preferences.ts` (`prefsVersion: 4`) and `componentManager.ts` for modular on-demand LFM3-Omni components.

## 0.1.0 — 2026-12-02
- Initial release of **Offline AI Companion** (`offline-ai-companion`).
- Vite 8 + Preact 11 + TypeScript 5.9 mobile-first PWA shell (`public/sw.js`, `manifest.webmanifest`).
- `@huggingface/transformers` v4 Web Worker with priority queue, `InterruptableStoppingCriteria`, `TextStreamer`, and `DynamicCache` prefix-epoch management.
- 4-level context & memory module (`src/ai/context/`): `TokenCounter`, `MemoryBank`, `RollingSummaryManager`, `ContextAssembler`.
- `@ikijs/engine` + `@ikijs/format` default character **Luna** with 16 expressions, lip-sync, gaze tracking, and image auto-rig.
- Pluggable TTS (`TinyVocaTtsEngine` + `WebSpeechTtsEngine` fallback), WhatsApp-style `AudioBubble` with real PCM waveform, and optional `Whisper-tiny` STT.
- Full local persistence via Dexie 4 (`IndexedDB`) + `localStorage` + `Cache API`, with complete JSON export/import and one-tap clear.
