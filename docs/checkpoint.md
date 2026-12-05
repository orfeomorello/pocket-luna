# Checkpoint — 2026-12-03

## Stato attuale
- **Modello attivo**: `onnx-community/gemma-4-E2B-it-qat-mobile-ONNX` (predefinito, ~2.57 GB: `decoder_model_merged_q2f16`, `embed_tokens_q2f16`, `audio_encoder_q2f16`, `vision_encoder_fp16`) con `onnx-community/gemma-4-E2B-it-ONNX` (`q4f16` / `q4`) selezionabile in Impostazioni → Avanzate.
- **Engine**: `@huggingface/transformers@4.3.2` (`Gemma4ForConditionalGeneration` + `AutoProcessor` + `RawImage`) in `src/worker/llm.worker.ts` con cache OPFS (`models-cache`), fallback automatico WebGPU → WASM, e parametri ufficiali Gemma 4 (`temperature: 1.0, top_k: 64, top_p: 0.95`, `enable_thinking: false`).
- **Multimodalità**:
  - Fino a **10 foto** per messaggio (`InputBar` + `MessageBubble` + `prepareImageAttachment`), con memoria visiva multi-turno in RAM worker.
  - **Audio-in nativo** + trascrizione ASR in background.
  - **Risposte vocali**: `WebSpeechTtsEngine` con `AudioBubble` stile WhatsApp/Telegram (trascrizioni nascoste di default).
- **Privacy & UX**: Chat normale + Chat anonima RAM-only (`+ Nuova chat ▾`), Memory Bank `OFF` di default, contesto data/ora locale, export/import JSON completo.
- **Verifiche statiche**: `npm run typecheck` OK, `npm test` 12/12 file (35/35 test) OK, `npm run build` OK.
