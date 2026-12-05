# Pocket Luna

Un'applicazione web **100% offline, mobile-first e privata** per conversare con un personaggio AI animato 2.5D in stile anime soft direttamente nel browser (WebGPU/WASM).

## Garanzia di Privacy
- **Tutto resta sul tuo dispositivo** (`IndexedDB` via Dexie, `localStorage` e `Cache API`).
- **Zero server, zero account, zero analytics, zero tracking**.
- Puoi **esportare** l'intero stato dell'app o la sola memoria in JSON leggibile, **importare** un backup o **cancellare tutto con un tocco**.

## Architettura
- **UI**: Preact + Vite + CSS mobile-first ispirato a NariYume (tema chiaro/scuro automatico, IT/EN, chat normale e chat anonima in RAM, lazy-loading di modali e asset del personaggio, paginazione chat).
- **LLM multimodale locale**: `@huggingface/transformers` v4.3.2 (`onnx-community/gemma-4-E2B-it-ONNX` `q4f16` predefinito ~3.38 GB, o `onnx-community/gemma-4-E2B-it-qat-mobile-ONNX` `q2f16` ~2.57 GB in Avanzate per dispositivi con poca RAM) in Web Worker dedicato con cache OPFS (`models-cache`), **caricamento serializzato 1 sessione ONNX alla volta** (`src/ai/sessionLoadCoordinator.ts`) per dimezzare il picco RAM su Android, trasferimenti zero-copy (`Transferable`), supporto fino a **10 foto** per messaggio con memoria visiva multi-turno e **KV-cache preservata** tra i turni. Sampling ufficiale Gemma 4 (`temperature: 1.0, top_k: 64, top_p: 0.95`).
- **GPU Load Governor (`src/utils/gpuGovernor.ts`)**: coordina WebGL2 e WebGPU per evitare crash e picchi GPU (montaggio WebGL2 differito durante caricamento/compilazione ONNX, modalità `eco` leggera a 18 FPS durante l'inferenza così il personaggio resta vivo, cooldown post-generazione, task AI in background sospesi a scheda nascosta, **auto-pausa configurabile in background** con default a `60s` su mobile per liberare la RAM WebGPU/ONNX e risveglio su richiesta/primo messaggio, e rilascio VRAM/KV-cache in modalità desktop).
- **Contesto a 4 livelli (`src/ai/context/`)**:
  - `L0`: System prompt + data/ora locale + presenza/scena/meteo + livello di sintonia (mai troncato)
  - `L1`: Memory Bank strutturato (disattivato di default, attivabile in Impostazioni)
  - `L2`: Rolling Summary in background con rebuild periodico anti-drift
  - `L3`: Finestra recente con taglio su confine di turno utente
- **Personaggio 2.5D (`src/character/`)**: `@ikijs/engine` + `@ikijs/format` (MIT) con personaggio built-in **Luna** in formato WebP leggero, 16 espressioni facciali, lip-sync, gaze tracking, fisica dei capelli, **8 scenari** (Café, Stanza, Sakura, Spiaggia, Libreria, Terrazza, Pizzeria italiana, Neutro), luci dinamiche, **meteo CSS** (pioggia/neve), **suoni d'ambiente procedurali** via Web Audio API (0 KB di MP3) e livello di **sintonia**. Supporto opzionale secondario a `livliv` mode. Pipeline Python per generare rig 2.5D in `scripts/generate_iki_character.py` (vedi `docs/ANIME-CHARACTER-WORKFLOW.md`).
- **Substrato modulare di Intent (`src/ai/intents/`)**: registro estensibile (con guida discreta in alto a destra e tap-per-provare) per selfie in chat, cambio scena/luce/meteo, suoni d'ambiente, ora/data esatta, timer/Pomodoro con avviso sonoro, **Tris interattivo (`❌⭕`)**, mini-giochi equi (dado, moneta, scelta, sasso-carta-forbice), espressioni, memoria esplicita, controllo voce e buonanotte/auto-pausa.
- **Voce (`src/ai/tts.ts`, `src/audio/waveform.ts`, `src/components/VoiceRecorder.tsx`)**:
  - **Input vocale**: registrazione microfono con DSP (`echoCancellation`, `noiseSuppression`, `autoGainControl`), rimozione DC-offset, trim dei silenzi e normalizzazione sicura; pipeline **Trascrivi prima (ASR greedy) → Rispondi in testo** (con fallback automatico ad audio diretto se la trascrizione è vuota) per mantenere la stessa qualità della chat scritta e preservare la KV-cache.
  - **Output vocale**: `WebSpeechTtsEngine` locale con selezione automatica della migliore voce di sistema (Neural/Natural/Online) in bolle `AudioBubble` stile WhatsApp/Telegram con trascrizione comprimibile.

## Come aggiungere un personaggio `.iki` o estendere le espressioni
1. Apri il pannello **Personaggio** (tap sul nome in alto a sinistra).
2. Usa **Carica file `.iki`** per importare un modello conforme a `@ikijs/format`, oppure **Crea personaggio da immagine (Auto-Rig)** per generare un `.iki` animato da una PNG/JPG/WebP locale.
3. Per aggiungere nuove espressioni al modello built-in, aggiornale in `scripts/generate_iki_character.py` (rigenerando `public/characters/luna/luna.iki`) oppure nel tuo file `.iki` personalizzato, e aggiungi l'ID corrispondente in `CANONICAL_EMOTIONS` (`src/ai/responseNormalizer.ts`).

## Sviluppo e Verifica
```bash
npm install
npm run dev        # Avvio sviluppo locale
npm run typecheck  # Verifica TypeScript
npm test           # Test unitari e di integrazione (Vitest)
npm run build      # Build statico di produzione in dist/
```

## Hosting Statico
Il bundle `dist/` è 100% statico e compatibile con GitHub Pages, Netlify, Cloudflare Pages, Codeberg Pages o equivalente senza cookie né script iniettati.

### Pubblicazione rapida di test su Surge.sh
```bash
npm run build && npx surge dist <tuo-nome-test>.surge.sh
```
Passando lo stesso sottodominio fisso mantieni la cache OPFS dei modelli e i dati in IndexedDB tra un deploy e l'altro. Apri l'URL in **HTTPS** (`https://<tuo-nome-test>.surge.sh`): HTTPS è necessario per WebGPU, OPFS, microfono e Service Worker.

## Licenza
Codice sorgente rilasciato sotto licenza **[MIT](LICENSE)** (compatibile con tutte le dipendenze MIT / Apache-2.0). I pesi dei modelli **Gemma 4** non sono inclusi in questo repository: vengono scaricati direttamente dal browser da Hugging Face e restano soggetti ai termini di licenza Gemma di Google.

## Disclaimer
Software fornito "as-is" senza garanzie. Il companion AI non sostituisce consulenza medica, psicologica, legale o fiscale.
