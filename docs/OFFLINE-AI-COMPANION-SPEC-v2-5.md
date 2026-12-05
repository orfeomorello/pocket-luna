# Offline AI Companion – Specifiche Tecniche Complete

> **Documento di specifica tecnica**  
> **Versione 2** - sezione 8 (Sistema Conversazione e Gestione del Contesto) riscritta; nuova sezione 14 (Strumenti valutati).  
> Progetto: Companion AI 100% offline, mobile-first, giocoso  
> Stack: Node.js + Vite + Transformers.js v4+ + tiny-voca-it + **Iki (default)** + livliv-dev/player (secondaria) + (opzionale) Whisper-tiny  
> Obiettivo: Questo documento deve essere utilizzabile come **unico prompt** per un LLM capace di generare l’intera applicazione.
>
> **Stato Implementazione (`v0.1.0` — 2026-12-02):**  
> - **MVP implementato e verificato** in `src/` (Preact 11 + Vite 8 + TypeScript 5.9 + Dexie 4 + `@huggingface/transformers` 4.3.2 + `@ikijs/engine` 0.13.1).  
> - **Modello LLM di default aggiornato**: `onnx-community/gemma-3-1b-it-ONNX-GQA` (`q4`, ~819 MB, attivazioni FP32 su WebGPU), con `Qwen2.5-1.5B-Instruct`, `Qwen2.5-0.5B-Instruct` e `Qwen3-0.6B-ONNX` selezionabili in Impostazioni → Avanzate (`q4f16` disabilitato come default per instabilità numerica su WebGPU Intel Arc).  
> - **Cache modelli persistente**: implementata cache custom **OPFS-first** (`src/ai/modelCache.ts`, `models-cache`) con fallback `Cache API` e distinzione in UI tra `loading_cache` (offline, 0 richieste di rete) e `downloading`.  
> - **UX vocale stile WhatsApp/Telegram**: modalità `voiceReplyMode: 'on-voice'` di default (i messaggi testuali restano silenziosi; i vocali ricevono una bolla audio con ▶ Play/Pause, waveform, `mm:ss`, trascrizione espandibile), bottone **🎤** sempre visibile con caricamento on-demand di `Whisper-tiny`, e fallback `WebSpeechTtsEngine` affiancato a `TinyVocaTtsEngine` (caricamento `.onnx` locali).

---

## 0. Come usare questo documento

### 0.1 Quale file sei

Questa è la **specifica di prodotto e architettura** dell'app: descrive cosa costruire e perché. Il file fratello `CONTEXT-MEMORY-MODULE-SPEC.md` contiene il livello implementativo (codice TypeScript, schema dati, API) del solo modulo di gestione del contesto.

### 0.2 Cosa devi produrre

L'intera applicazione: scaffold Vite, UI mobile-first, pipeline LLM/TTS/STT, personaggio animato, persistenza e gestione del contesto. Questo documento è autosufficiente per l'architettura, ma **non** per il codice del modulo di contesto.

### 0.3 Ordine di esecuzione

1. **Leggi questo documento per intero** prima di scrivere codice.
2. **Per il solo modulo `src/ai/context/`**, leggi anche `CONTEXT-MEMORY-MODULE-SPEC.md`: contiene le interfacce TypeScript, il formato di scambio dati e la checklist di accettazione. **Non reinventare** quelle scelte: sono verificate e deliberate.
3. Implementa seguendo le fasi della sezione 12 e i criteri di completamento della sezione 15.7.
4. Ambiente, dipendenze, configurazione e matrice browser: **sezione 15** — da leggere prima di scrivere codice. L'onboarding (§5.5) e un requisito funzionale, non un extra: al primo avvio l'app non deve mai mostrare una chat vuota con una barra di download.
4. Verifica con le checklist di sezione 8.12 (contesto) e 11.

### 0.4 Vincoli non negoziabili

- **Zero server**: nessuna chiamata di rete dopo il primo caricamento dei modelli.
- **Nessuna dipendenza esterna per la gestione del contesto**: il modulo è interno (sezione 14.4).
- **Transformers.js v4+**: la v3 non ha `DynamicCache` (sezione 8.8).
- **Offline by default**: memoria e persistenza restano sul dispositivo, esportabili e cancellabili.

---

---

## 1. Visione del Prodotto

Creare un’applicazione web **completamente offline** che permette di conversare con un personaggio AI animato (stile companion anime soft), con:

- Chat testuale
- Messaggi vocali (stile WhatsApp/Telegram)
- Risposte vocali dell’AI
- Personaggio 2D animato con emozioni e lip-sync
- Esperienza mobile-first, giocosa e calda
- Zero dipendenza da server dopo il primo caricamento dei modelli

L’esperienza utente deve ispirarsi fortemente a **NariYume** (https://nariyume.com/app): personaggio in primo piano, atmosfera soft/pastello, interazioni naturali, sensazione di “compagna presente”.

---

## 2. Obiettivi Principali

| Priorità | Obiettivo |
|----------|---------|
| P0 | Funzionamento 100% offline dopo il download iniziale dei modelli |
| P0 | Interfaccia mobile-first, giocosa, ispirata a NariYume |
| P0 | Chat testuale + risposte vocali (TTS) |
| P0 | Personaggio animato con **Iki** (emozioni + lip-sync) |
| P1 | Messaggi vocali inviati dall’utente (STT con Whisper-tiny) |
| P1 | Persistenza conversazione (localStorage / IndexedDB) |
| P2 | Supporto secondario a livliv-dev/player (come alternativa) |
| P2 | Sistema di emozioni estendibile (ispirato a Kujira) |
| P2 | Supporto a più personaggi + creazione custom |
| P3 | Installabile come PWA |

---

## 3. Stack Tecnologico

### Core
- **Runtime**: browser moderno — **Chrome/Edge 113+**, Chrome Android 158+, Safari 26+ (iOS incluso). Firefox solo con flag: vedi la matrice completa in **sezione 15.4**
- **Build tool**: Vite (Node.js)
- **Linguaggio**: TypeScript preferito (o JavaScript moderno)
- **Framework UI**: Vanilla JS / Preact / Solid / Vue leggero (evitare React se non strettamente necessario per mantenere il bundle piccolo). Consigliato: **Preact** o **SolidJS**.

### AI & Voice
| Componente | Libreria / Modello | Note |
|------------|---------------------|------|
| LLM | **Transformers.js v4+** + `onnx-community/Qwen2.5-0.5B-Instruct` (o `onnx-community/Qwen3-0.6B-ONNX`) | Preferire WebGPU, fallback WASM. **v4 è il minimo**: `DynamicCache` / `past_key_values` (riuso KV cache, §8.8) esistono solo dalla v4 — in v3 non c'è `DynamicCache` |
| TTS | **tiny-voca-it** (https://github.com/carbogninalberto/tiny-voca-it) | 6.77M parametri, ~27 MB fp32, voci Lorenzo/Chiara, italiano. **Work in progress e pesi non pubblici: vedi §7** |
| STT (opzionale) | Transformers.js + Whisper-tiny | Solo per messaggi vocali utente |
| **Animazione (default)** | **Iki** (`@ikijs/engine` + `@ikijs/format`) | MIT, forte sull’auto-rig da immagine/prompt, massima libertà di estensione |
| Animazione (secondaria) | livliv-dev/player (`@livliv-dev/player`) | Leggerissimo, tanti personaggi pronti. Link: [GitHub](https://github.com/livliv-dev/player) · [Demo](https://livliv-dev.github.io/player/) · [sito](https://livliv.ai) |

### Altri
- Persistenza: `localStorage` + IndexedDB (per storia conversazione e preferenze)
- Audio: Web Audio API + MediaRecorder
- PWA: Vite PWA plugin (opzionale ma consigliato)

---

## 4. Architettura Generale

```
┌─────────────────────────────────────────────────────────────┐
│                        UI Layer                              │
│  (Mobile-first, personaggio grande + chat sotto)             │
└──────────────────────┬──────────────────────────────────────┘
                       │
┌──────────────────────▼──────────────────────────────────────┐
│                   App Controller                             │
│  - Gestione stato conversazione                              │
│  - Coordinamento LLM ↔ TTS ↔ Character Engine ↔ STT          │
└──────┬──────────┬──────────┬──────────┬─────────────────────┘
       │          │          │          │
┌──────▼──┐  ┌────▼────┐  ┌──▼──────┐  ┌───▼────┐
│   LLM   │  │   TTS   │  │  Iki    │  │  STT   │
│ Qwen    │  │tiny-voca│  │(default)│  │Whisper │
│ 0.5B    │  │   -it   │  │ + livliv│  │ -tiny  │
└─────────┘  └─────────┘  └─────────┘  └────────┘
```

### Flusso tipico di una risposta

1. Utente invia testo **oppure** registra un messaggio vocale
2. Se audio → Whisper-tiny trascrive → testo
3. Testo + storia conversazione + system prompt → Qwen
4. Qwen restituisce testo risposta + (opzionale) emozione suggerita
5. tiny-voca-it genera audio dalla risposta
6. Motore personaggio (Iki di default) esegue lip-sync in sincronia con l’audio + attiva l’emozione
7. Messaggio (testo + audio) appare nella chat

---

## 5. Specifiche UI / UX (Mobile-First & Giocosa)

### Principi di design
- **Mobile-first** assoluto
- Atmosfera **soft, calda, giocosa** (pastel colors, bordi arrotondati, ombre soft)
- Personaggio **sempre in evidenza** (non ridotto a piccolo avatar)
- Chat che non copre mai completamente il personaggio
- Transizioni fluide e micro-interazioni piacevoli
- Supporto chiaro a modalità chiara/scura (o auto)

### Layout consigliato (mobile)

```
┌──────────────────────────────┐
│  Header leggero (nome + status) │
├──────────────────────────────┤
│                              │
│                              │
│      PERSONAGGIO             │  ← Area dominante (55-65% altezza)
│      (canvas WebGL)          │
│                              │
│                              │
├──────────────────────────────┤
│  Chat messages (scrollable)  │  ← Bolle stile WhatsApp/Telegram
│  • Messaggi utente a destra  │
│  • Messaggi AI a sinistra    │
│  • Supporto audio messages   │
├──────────────────────────────┤
│  Input bar + microfono       │
│  [  Testo...          ] [🎤] │
└──────────────────────────────┘
```

### Elementi chiave ispirati a NariYume
- Personaggio a figura intera o mezzo busto, centrato
- Sfondo soft (stanza illustrata o gradiente pastello)
- Bolle di chat arrotondate, con leggera ombra
- Messaggi vocali con waveform o durata + bottone play
- Feedback visivo quando l’AI sta “pensando” o parlando
- Piccole animazioni di idle sul personaggio (respiro, sguardo, blink)

### Comportamenti interattivi
- Tap sul personaggio → piccola reazione (emozione random leggera o “poke”)
- Long-press sul microfono → registrazione messaggio vocale
- Possibilità di interrompere la risposta dell’AI
- Visualizzazione trascrizione sotto i messaggi vocali (opzionale, toggle)

---

## 5.5 Onboarding e Primo Avvio

Il primo avvio e il momento piu delicato dell`app: si scarica mezzo gigabyte di pesi prima che il companion possa dire una parola. Il rischio e che l`utente veda una barra di caricamento e se ne vada. La soluzione non e nascondere il caricamento, ma **dargli un significato**: il personaggio si presenta, guarda intorno stupito, e racconta cosa sta facendo mentre i modelli scendono.

### 5.5.1 Il flusso in 5 atti

Il personaggio e gia visibile e animato **prima** di qualsiasi download: il runtime Iki e i texture del personaggio pesano pochi MB e si caricano subito. Il download pesante parte dopo, e la chat non e vuota: e gia popolata dai messaggi di onboarding, che sono messaggi di chat veri, salvati come i primi turni della conversazione.

| Atto | Cosa vede l`utente | Cosa succede tecnicamente |
|------|-------------------|----------------------------|
| **1. Il risveglio** | Il personaggio appare, si stiracchia, guarda intorno con stupore. Dice: *"Ehi… tutto nuovo qui. Mi sono appena svegliata."* | Nessun download. Solo UI + runtime Iki. Nessuna rete. |
| **2. La coscienza** | *"Per parlare con te devo inizializzare la mia coscienza… ci vuole un po', non ti preoccupare."* + barra di progresso | Download del modello LLM tramite `progress_callback` (§5.5.4) |
| **3. La voce** | *"Ecco la mia voce. Ora ti sento."* | Download TTS (tiny-voca-it, ~9 MB) |
| **4. Il primo pensiero** | *"Adesso sono qui. Raccontami qualcosa di te?"* | LLM pronto: primo turno di chat reale |
| **5. La chat** | Il campo input diventa attivo, il personaggio e in ascolto | Stato normale dell`app |

Gli atti 1-3 sono **messaggi di chat veri**, non overlay: entrano nella cronologia, si possono rileggere, e l`LLM li vede come contesto. Questo risolve due problemi in uno: la chat non appare mai vuota, e il modello sa gia che si sta appena incontrando.

### 5.5.2 L'illusione che rende gradevole l'attesa

Il principio: **il caricamento viene narrato dal personaggio, non da un pannello di sistema.**

- Il progress bar e un elemento della UI del companion, non un dialogo di sistema: sta sotto la chat, in un piccolo pannello con il volto del personaggio.
- Il testo della barra e **il personaggio che parla**, non una stringa tecnica. La stringa tecnica ("483 MB / 512 MB") sta in secondo piano, in caratteri piccoli, per chi la vuole.
- Il personaggio reagisce all'evento: quando un file finisce, cambia espressione (lieve sorpresa quando il modello e completo), quando il download e al 100% ma il modello si sta caricando in memoria, dice *"Sto entrando in me stessa…"*.
- Il messaggio non sparisce: la chat cresce mentre si scarica.

L'errore da evitare e il contrario: una schermata bianca con la scritta "Download in corso 47%". E tecnicamente onesto e, per un utente, incomprensibile e mortale.

### 5.5.3 Il canale: la chat è il mezzo di comunicazione primario

**La chat non è una funzionalità dell'app: è l'app.** Questo vale dal primo avvio, e vale per il resto della vita del prodotto. Ne segue una conseguenza architetturale precisa:

- **Prima che l'LLM sia pronto, la chat resta il canale attivo** — i messaggi dell'onboarding viaggiano attraverso lo stesso canale, lo stesso renderer, la stessa persistenza. Nessuna schermata separata, nessun modal, nessun "preloader" da cui poi si esce.
- **Il campo input è attivo fin dall'atto 1**, ma inviare un messaggio a un LLM non scaricato non ha senso: il pulsante di invio resta disabilitato e mostra un tooltip ("Sto scaricando la mia coscienza…"). Il campo però è già focalizzabile e scrivibile: se l'utente digita, il testo resta in attesa e viene inviato appena l'LLM è pronto. Nessuna perdita di input.
- **La cronologia non ha vuoti**: i messaggi di onboarding sono turni reali, con timestamp, persistiti in IndexedDB, e leggibili dopo.

#### Il flusso è definito, non improvvisato

I messaggi dell'onboarding sono **scriptati**, non generati dall'LLM (che non esiste ancora) e non casuali. Ogni messaggio ha:

- un **testo esatto** (scritto una volta, in italiano, e versionato come una risorsa);
- un **momento** in cui appare (dopo X secondi, o al completamento di un download);
- un **effetto** associato: espressione del personaggio, eventuale audio, stato della barra;
- una **condizione di avanzamento**: cosa deve essere vero per passare al messaggio successivo.

Il flusso è una macchina a stati, non una sequenza di timer. Ogni messaggio ha una condizione di attivazione, così l'onboarding non si blocca se un download rallenta:

`
type OnboardingStep = {
  id: string
  text: string                  // testo esatto del messaggio
  emotion?: string              // espressione Iki durante il messaggio
  audio?: boolean               // pronunciato via TTS
  requires: 'ui' | 'tts' | 'llm' | 'stt'   // componente pronto
  progress?: boolean            // mostra/aggiorna la barra sotto la chat
}
`

**La regola d'oro**: nessun messaggio appare se il componente che lo produce non è pronto. Il messaggio *"Ecco la mia voce"* non compare prima che il TTS sia caricato — altrimenti il personaggio promette una voce che non ha ancora.

#### Messaggi audio: solo quando tutto è pronto

Gli scambi audio sono possibili **solo se sono presenti tutti i componenti necessari**:

| Per | Serve | Se manca |
|-----|-------|----------|
| messaggio vocale dell'utente | STT (Whisper) | il bottone del microfono non compare; resta solo la tastiera |
| messaggio vocale del companion | TTS | la bolla audio non è disponibile: si vede il testo |
| risposta del companion | LLM + TTS | la chat testuale resta attiva |

Il principio è **degradazione graceful**: ogni funzione che non è ancora disponibile semplicemente non c'è, senza errori e senza placeholder grigi. Il campo di testo resta sempre funzionante, perché la chat testuale non dipende da nessun download.

**Vincolo importante sul TTS**: tiny-voca-it (fork italiano, Apache-2.0, 6.77M parametri, ~27 MB in fp32, voci Lorenzo e Chiara) è ancora *work in progress* (novembre 2026): l'intelligibilità è buona ma resta una leggera traccia metallica su alcune voci. Inoltre **i pesi ONNX del modello italiano non sono pubblici su Hugging Face** (il repo è privato e richiede un token). Questo va risolto **prima** di dare per implementata la voce: alternativa con l'upstream inglese, altri modelli TTS italiani, oppure fork con pesi pubblicati. La sezione 7 deve trattarlo come punto aperto, non come fatto acquisito.

#### La bolla audio, stile WhatsApp / Telegram

La visualizzazione dei messaggi audio segue il pattern ormai consolidato:

`
| Elemento | Comportamento |
|----------|---------------|
| Bolla | Stessa forma e stile della bolla testuale, con larghezza minima e max |
| Play / Pause | Pulsante a sinistra, icona che cambia durante la riproduzione |
| Durata | Secondi, aggiornata in tempo reale durante il playback (mm:ss) |
| Waveform | Barre sottili, disegnate dall'ampiezza dell'audio, con la parte riprodotta evidenziata |
| Traccia | Traccia orizzontale sotto la durata, trascinabile per cercare un punto |
| Stato di ascolto | Onda animata al posto dell'icona, stile "voice message" |
| Marker di lettura | Pallino colorato, come WhatsApp |
| Avanzamento | Il colore si riempie man mano che l'audio avanza |
`

Dettagli di implementazione che fanno la differenza rispetto a una barra di progresso generica:

- **Il waveform si calcola dall'audio reale** (buffer PCM), non è un'animazione cosmetica: si decodifica il file e si estrae l'envelope per picchi. È così che la forma dice qualcosa sul messaggio.
- **La durata è nota prima del playback**: si calcola dal buffer, quindi la bolla mostra la durata vera immediatamente, anche prima dell'auto-play.
- **Una sola riproduzione per volta**: come in Telegram/WA, avviare un messaggio ferma gli altri.
- **Riproduzione automatica**: il messaggio audio del companion parte da solo (appena il TTS è pronto), coerente con il lip-sync.
- **La bolla audio ha anche trascrizione**: toccandola si espande la trascrizione (per i messaggi dell'utente e, se si vuole, per il companion).
- **Download/esporta**: opzionale, ma coerente con la regola "esporta tutto" della sezione 8.10.
- **Riproduzione sempre possibile offline**: il file audio è in IndexedDB, non solo in RAM.

#### Come si producono i messaggi audio del companion

Il TTS non produce direttamente un file riproducibile e finito: **produce frammenti**, e la bolla si riempie mentre arriva.

`
Worker TTS (stesso pattern del worker LLM):
  postMessage({ type: 'speak', id, text, voice, speed })
  ->
  postMessage({ type: 'sentence', id, index, total })   // frase in arrivo
  postMessage({ type: 'done', id, audio, sampleRate })    // audio completo
`

Questo è esattamente il protocollo della worker di tiny-voca-it (verificato nel sorgente del fork): `load` → `ready` (con le voci disponibili), poi `speak` → `sentence` per ogni frase → `done` con l'audio completo e il `sampleRate`.

Perciò la bolla audio del companion si costruisce in due tempi:

1. **Durante**: la bolla appare subito, con stato "generazione" e le prime frasi in riproduzione via Web Audio — il lip-sync parte subito, senza aspettare il file finito.
2. **Dopo**: quando arriva `done`, l'audio completo viene salvato in IndexedDB e la bolla diventa riproducibile e ricercabile (traccia, waveform definitivo).

Il vantaggio è duplice: l'utente sente la voce subito, e il messaggio resta una normale bolla audio una volta finito.

#### Lip-sync

Il lip-sync consuma lo stesso stream audio che alimenta la bolla. La sorgente unica è l'**AudioContext**: si schedula un `AudioBufferSourceNode` e si legge il suo `currentTime` per pilotare `player.setParameter('MouthOpen', ...)`. Il parametro è già previsto dall'API Iki (§6).

Se il TTS non è pronto, il personaggio parla solo testo e il viso usa le animazioni idle: la chat non è mai bloccata da un componente mancante.

### 5.5.4 La catena dei download

I download avvengono in sequenza, non in parallelo: in parallelo si saturerebbe la banda e nessun elemento finirebbe prima. Ogni componente scarica a sua volta e l'UI si aggiorna al completamento.

| # | Componente | Peso | Note |
|---|-----------|------|------|
| 0 | Runtime Iki + texture personaggio | pochi MB | gia in cache, mostra il personaggio subito |
| 1 | LLM (Qwen q4f16) | ~483 MB | il download grosso; il contatore e questo |
| 2 | TTS (tiny-voca-it) | ~9 MB | dopo l'LLM: e veloce, e il personaggio parla subito |
| 3 | STT (Whisper-tiny, opzionale) | ~41 MB int8 | solo se l'utente abilita la voce in ingresso |

**API di progresso**: transformers.js espone `progress_callback` con questi eventi (verificati nel sorgente v4):

| `status` | Significato | Dato utile |
|------------|-------------|-----------|
| `initiate` | file iniziato | `file` |
| `download` | download iniziato | `file` |
| `progress` | avanzamento | `file`, `loaded`, `total`, `progress` (0-100) |
| `done` | file completato | `file` |

Per il calcolo della barra: `progress = sum loaded / sum total` **normalizzato sui soli file del modello LLM**, altrimenti la barra si muove a scatti quando cambia il file.

Fase distinta dal download: **il caricamento in memoria** (creazione sessione ONNX Runtime Web) non emette progressione e puo durare 5-20 secondi. Va trattata come fase esplicita con il messaggio *"Sto entrando in me stessa…"*, altrimenti la barra piena sembra un blocco. Questa fase non e un bug: e il momento in cui l'LLM diventa vivo.

### 5.5.5 Rilevamento prima installazione e ripresa

All'avvio si verifica cosa c'e gia sul dispositivo, prima di mostrare qualsiasi UI:

- **Prima installazione**: nessun modello in cache → flusso onboarding completo.
- **Installazione ripresa**: modello parzialmente in cache → **riprendere il download**, non ricominciare. Il Cache API supporta il resume: si verifica la presenza dei singoli file e si scarica solo quelli mancanti.
- **Installazione completa**: modello in cache → si salta direttamente all'atto 4, con un breve messaggio di bentornato ("Ti ricordi? Avevi detto che…").
- **Aggiornamento del modello**: cache con versione diversa da quella richiesta → offerta di aggiornamento esplicita, non un download silenzioso.

La cache dei modelli usa il **Cache API** del browser (integrato in transformers.js). Il trucco utile: si salva un marker in `localStorage` con versione del modello + hash dei file, cosi il rilevamento e immediato e non richiede di interrogare la cache all'avvio.

### 5.5.6 Le impostazioni: due livelli

Lo stesso principio del resto dell'app: la parte tecnica esiste, ma non e la prima cosa che si vede.

**Impostazioni base** (aperte per default):

- Personaggio attivo e come cambiarlo
- Voce (**Chiara** per default / Lorenzo), volume, velocita
- Tema chiaro/scuro
- Lingua
- **"Ricorda di me"**: interruttore per la memoria persistente + link al pannello dei fatti (§8.7) + "cancella tutto"

**Impostazioni avanzate** (sezione separata, richiede un tap per aprirla):

- Modello e quantizzazione (q4f16 / q4 / int8) con i pesi reali mostrati
- Contesto: budget in token, messaggi recenti, soglia di compattazione
- Accelerazione: WebGPU / WASM, con diagnostica del dispositivo
- Memoria: elenco dei fatti, import/export JSON, reset
- Avanzato: cache KV, dispose, rigenerazione del riassunto

In piu, nelle impostazioni c e il **pannello Componenti** (§5.5.10) che elenca ogni componente scaricato con il peso, lo stato, e i pulsanti per scaricare, aggiornare o rimuovere. E anche il posto dove si recupera spazio quando il download fallisce.

### 5.5.7 Errori e fallback

Il primo avvio e il momento piu probabile di fallire: rete instabile, spazio insufficiente, WebGPU assente. Ogni errore ha una risposta che parla come il personaggio e offre un'azione concreta:

| Errore | Cosa dice il personaggio | Azione |
|--------|-------------------------|--------|
| Download interrotto | *"Mi sono interrotta un attimo… riprendo da dove ero."* | Ripresa automatica dal file interrotto |
| Spazio insufficiente | *"Non c'e abbastanza spazio per me. Liberane un po' e riproviamo."* | Link alle impostazioni Asset |
| WebGPU assente | *"Posso comunque parlare, ma un po' piu lentamente."* | Fallback WASM automatico + avviso |
| Errore di rete | *"Non riesco a sentirti… aspetto un attimo."* | Retry con backoff + pulsante "Riprova" |
| Utente chiude la pagina | — | Il download riprende al rientro (il modello resta in cache) |

**Priorita all'app funzionante**: se il download del LLM fallisce, l'app deve restare comunque usabile — il personaggio c'e, la chat e attiva, e si puo parlare in una modalita ridotta (solo TTS, o risposte a scelta). Meglio un companion imperfetto che una pagina di errore.

### 5.5.8 Criteri di accettazione

- [x] Al primo avvio il personaggio e visibile e animato **prima** di qualsiasi download
- [x] La chat non e mai vuota: contiene i messaggi di onboarding
- [x] La barra di progresso avanza in modo continuo e riflette i byte reali scaricati
- [x] Il caricamento in memoria ONNX ha un messaggio dedicato (non sembra un blocco)
- [x] Il download interrotto riprende senza ricominciare da capo (cache atomica OPFS per file)
- [x] Rilevata l'installazione completa, l'app salta al primo turno reale
- [ ] Il personaggio parla durante il download (TTS pronto prima della fine dell'LLM) *(rimandato: in modalità WhatsApp/Telegram l'onboarding resta silenzioso e la voce ONNX `tiny-voca-it` richiede file locali; attivo fallback `WebSpeechTtsEngine` su richiesta)*
- [x] Le impostazioni base sono 4-5 voci; quelle tecniche sono in una sezione separata
- [x] Ogni errore di download offre un'azione concreta, non solo un messaggio
- [x] L'app resta usabile se il download del LLM fallisce

---

### 5.5.9 Il prompt modificabile e cosa NON si perde

Una domanda frequente: se l'utente modifica il system prompt nelle impostazioni, si perde tutto? **No.** La risposta breve:

| Cosa | Esito | Perche |
|------|-------|--------|
| **Modelli scaricati** | **restano** | stanno nel Cache API del browser, indipendenti dal prompt |
| **Storico della chat** | **resta** | e in IndexedDB, non toccato da una modifica di testo |
| **Memory bank (fatti)** | **resta** | i fatti su di te non dipendono da come e impostato il personaggio |
| **Riassunto rolling** | **resta** | descrive la conversazione, non il personaggio |
| **KV cache** | **si invalida** | la cache e posizionale: cambiare il prefisso la rende incoerente |
| **Audio gia generati** | **restano** | i messaggi vocali passati sono registrati cosi come sono |

In sostanza: **cambiare il prompt costa un solo prefill**, non un re-download e non una perdita di conversazione. Il prezzo e un paio di secondi di attesa al messaggio successivo, il tempo di ricodificare il prefisso con il nuovo testo. Nulla di piu.

**Il caso limite da mettere in conto**: se il prompt cambia in modo radicale (da persona timida a persona vivace, o da companion ad assistente), i messaggi gia scritti nella chat appartengono a una "personalita" precedente. Non e un bug, e una conseguenza narrativa — e comunque un caso raro. Per questo l'app offre due azioni distinte, da non confondere:

- **"Salva e applica"** (non distruttivo): cambia il prompt, invalida la cache, **mantiene** chat e memoria. Uso normale.
- **"Ricomincia da capo"** (distruttivo, con conferma esplicita): azzera chat, riassunto e memory bank. **Non** tocca i modelli scaricati, quindi non richiede re-download.

La regola da tenere presente: **i modelli non appartengono al personaggio**. Il prompt e la memoria appartengono al personaggio; i pesi appartengono al dispositivo.

#### Come funziona tecnicamente

Il prompt modificabile e il **L0** (§8.2). Al salvataggio:

`
1. si salva il nuovo testo in IndexedDB (tabella personaggi / settings)
2. si invalida la KV cache: cache.dispose() e nuova DynamicCache  (§8.8)
3. si registra un nuovo hash del prefisso: l'epoca di prefisso cambia
4. al turno successivo il prompt viene ricodificato da zero — costo: 1 prefill
`

Nessun download, nessuna cancellazione, nessuna perdita. Il costo e un solo prefill, pagato una volta.

#### Cosa e editabile, e cosa no

| Elemento | Editabile | Note |
|----------|-----------|------|
| System prompt (personalita) | **si** | textarea con anteprima del prompt finale |
| Nome del personaggio | **si** | con placeholder [NomePersonaggio] nel template |
| Voce | **si** | **Chiara (default)** / Lorenzo |
| Velocita e pitch della voce | **si** | se supportati dal motore TTS |
| Istruzioni di estrazione fatti (L1) | si, avanzato | per utenti esperti |
| Istruzioni di riassunto (L2) | si, avanzato | per utenti esperti |
| Budget di contesto | si, avanzato | §8.4 |
| Modello LLM | si, avanzato | con peso e alternativa indicati |
| **File del modello** | **no** | non sono parametri: sono asset scaricati |

La regola che separa le due cose: **le impostazioni cambiano i parametri, gli asset si scaricano**. Il pannello Componenti (§5.5.10) gestisce i secondi; il resto e parametri.

### 5.5.10 Stato dei componenti e download dalle impostazioni

Nelle impostazioni deve esserci **lo stato di ogni componente**, con la possibilita di scaricare o aggiornare direttamente da li, senza dover passare dall'onboarding.

#### Il pannello Componenti

Ogni componente ha: stato, peso, azioni. Il peso e noto a priori (lo si conosce prima di scaricare), quindi la tabella si puo costruire staticamente e aggiornare solo lo stato.

| Componente | Peso | Scopo | Azioni |
|-----------|------|-------|---------|
| Runtime Iki | ~1.4 MB | motore del personaggio | scarica / aggiorna / rimuovi |
| Personaggio .iki | pochi MB | aspetto e animazioni | carica / scarica / rimuovi |
| LLM (Qwen q4f16) | ~483 MB | il cervello | scarica / aggiorna / rimuovi |
| TTS (tiny-voca-it) | ~27 MB | la voce | scarica / aggiorna / rimuovi |
| STT (Whisper-tiny) | ~41 MB | ascolto | scarica / aggiorna / rimuovi |

**Gli stati possibili** (5, non di piu):

`
type ComponentStatus =
  | 'not-downloaded'   // assente
  | 'downloading'      // in corso, con percentuale
  | 'downloaded'       // pronto e integro
  | 'update-available' // presente ma c'e una versione piu recente
  | 'error'            // download fallito, con motivo e pulsante 'Riprova'
`

**Il download parte dalle impostazioni esattamente come dall'onboarding**: stessa pipeline, stesso `progress_callback`, stessa barra. Il codice e condiviso — non due implementazioni da tenere allineate.

**Dove viene tenuto lo stato**: la verita sullo stato di un componente e nel **Cache API** del browser (i file sono li, o non ci sono). La UI non deve indovinare: lo stato si deriva da una verifica della cache, non da un flag che si potrebbe sbagliare.

In pratica, per ogni file atteso si fa un `cache.match(url)` e si controlla che la risposta ci sia. transformers.js usa il Cache API con la chiave `transformers-cache` (impostabile via `env.cacheKey`) e le chiavi sono gli URL assoluti dei file.

**Per elencare e cancellare**: il Cache API espone `cache.keys()` per enumerare e `cache.delete(url)` per rimuovere, quindi la tabella "Componenti" puo elencare tutto quello che c'e in cache, e il pulsante "rimuovi" cancella il singolo file. Attenzione: la cancellazione e per-componente, non per-modello — cancellando un singolo file ONNX il modello va ricaricato interamente.

**Il marker in `localStorage`** resta utile ma non e la fonte di verita: serve per la versione attesa e per distinguere "non scaricato" da "scaricato ma di una versione diversa" (che e il caso `update-available`).

#### Spazio su disco

La sezione mostra anche lo spazio occupato e quello disponibile, con `navigator.storage.estimate()`. Utile perche il caso piu comune di errore e **spazio esaurito**: la tabella lo dice prima che l'utente scarichi 483 MB.

#### Rete a consumo: non scaricare 483 MB di nascosto

Su una connessione mobile, 483 MB sono un costo per l utente. Prima di iniziare il download si deve **chiedere**, salvo esplicita autorizzazione precedente.

| Segnale | Comportamento |
|---------|---------------|
| `navigator.connection.saveData` attivo | **non** scaricare automaticamente: chiedere prima |
| tipo di connessione `cellular` | avviso con il peso esatto e il pulsante "scarica comunque" |
| `saveData` attivo | l utente ha chiesto di risparmiare: si scarica solo il necessario |
| connessione wifi / ethernet | scaricamento silenzioso, senza interruzioni |

Il rilevamento e asincrono e non deve bloccare l UI: l app parte comunque, e il download parte quando l utente conferma (o subito, se la rete e libera).

#### Il pulsante che mancava

**"Scarica tutto"**: un unico bottone che scarica in sequenza i componenti mancanti (LLM, TTS, STT), con la barra unica di §5.5.4. Per l'utente e il modo piu semplice di completare l'installazione, e per lo sviluppatore e il modo piu semplice di testare il flusso completo.

---

## 6. Sistema Personaggio

### Motore di default: Iki

**Motivo della scelta:**  
Iki è stato scelto come default principalmente perché permette di creare e usare personaggi **completamente propri**, senza vincoli di licenza di terzi. Molti personaggi pronti di livliv (es. Kujira) sono sotto licenza **CC BY-NC-SA 4.0** (non commerciale), il che li rende inadatti se in futuro il progetto dovesse diventare commerciale o essere distribuito pubblicamente.

- Pacchetti: `@ikijs/engine` + `@ikijs/format`
- Licenza: **MIT** (uso commerciale libero)
- Repository: https://github.com/zeikar/iki
- Punti di forza:
  - Auto-rig da una sola immagine o da prompt
  - Formato aperto `.iki`
  - Massima libertà di estensione delle espressioni
  - Idle motion (blink, breath, gaze, hair physics)
  - Nessun vincolo di licenza sui personaggi creati
- API principale:
  - `player.setParameter('MouthOpen', value)`
  - `motion.playExpression('smile')`
  - Supporto a espressioni custom illimitate

### Motore secondario: livliv-dev/player (opzionale)

- Pacchetto: `@livliv-dev/player`
- Link: https://github.com/livliv-dev/player · https://livliv-dev.github.io/player/ · https://livliv.ai
- Utile se si vogliono personaggi già pronti di alta qualità (es. Kujira) **per uso personale / non commerciale**
- Runtime molto leggero
- **Attenzione**: verificare sempre la licenza del personaggio scelto (molti sono NC)

### Espressioni target da supportare (ispirate a Kujira)

Il sistema di emozioni deve mirare a coprire questo set (priorità decrescente):

**Espressioni base (obbligatorie – già supportate da Iki auto-rig):**
- `neutral`
- `smile` / `happy`
- `laugh`
- `angry`
- `sad`
- `surprised`
- `shy`

**Espressioni avanzate (fortemente consigliate – da aggiungere via layer custom o pose):**
- `puffed`          → guance gonfie
- `wink`            → occhiolino
- `sleepy`          → occhi semi-chiusi / sonnolenta
- `smug`            → compiaciuta / sorrisetto
- `smitten`         → innamorata / cuore (blush forte o occhi speciali)
- `thinking`        → pensierosa

**Espressioni opzionali (nice-to-have):**
- `speechless`      → senza parole
- `wronged`         → imbronciata / offesa
- `embarrassed`     → imbarazzata (variante di shy)

Il modello deve permettere di aggiungere facilmente nuove espressioni in futuro (estendibilità del formato `.iki`).

#### Protocollo del marker emozione

Il modello esprime l emozione con un marker testuale. Il protocollo va definito con precisione, perche un 0.5B genera marker malformati piu spesso di quanto li genera bene.

```
Formato canonico:  [emozione] in coda al testo, una sola volta.
Vocabolario chiuso, 12 valori:
  base       neutral smile laugh angry sad surprised shy
  avanzato   puffed wink sleepy smug smitten thinking
  opzionale  speechless wronged embarrassed

Esempi validi:
  Buongiorno! Che ne dici di una passeggiata? [smile]
  Non ci credo... [surprised]

Esempi NON validi (da scartare o correggere):
  [smile] Buongiorno! Che ne dici?     <- marker in testa: si sposta in coda
  [SMILE] Buongiorno!                   -> vocabolario case-sensitive: si normalizza
  Buongiorno [smile] [laugh]            -> due marker: si tiene il primo
  Buongiorno [smiley]                   -> non nel vocabolario: si scarta
```

**Regole di parsing**, nell ordine:

1. si estraggono i marker con una regex che ammette solo i 12 valori esatti;
2. il marker deve comparire **in coda** (ultimi 40 caratteri): se e altrove, si sposta in coda;
3. se piu di un marker: si tiene il primo e si scartano gli altri;
4. il marker viene **rimosso dal testo** mostrato all utente;
5. se non c e un marker valido, l espressione di default e `neutral` — **mai** un errore.

Il fallback su `neutral` e importante: un marker non riconosciuto non deve mai far fallire la risposta. L emozione e un extra, il testo e la risposta.

**Il marker non e mai mostrato all utente**: e un segnale interno per Iki.

### Requisiti comuni
- Lip-sync sincronizzato con l’audio TTS
- Possibilità di cambiare espressione in base al contenuto della risposta dell’LLM (il modello può suggerire l’emozione)
- Idle motion realistici anche quando non parla
- Supporto a personaggi custom generati da immagine o da prompt

### Creazione personaggio custom
Il progetto deve essere progettato in modo che sia possibile:
1. Generare un nuovo personaggio da un’immagine (auto-rig Iki)
2. Generare un personaggio da prompt (tramite plugin Iki + modello di immagini)
3. Caricare un file `.iki` esterno
4. (Opzionale) Usare personaggi livliv già pronti

---

## 7. Pipeline Vocale

### TTS – tiny-voca-it

- Caricamento modello all’avvio (o lazy)
- Cache aggressiva (Cache API / OPFS)
- Streaming audio per frase (non per file finito): il protocollo della worker e
  `load` → `ready`, poi `speak` → `sentence` (per frase) → `done` (audio completo + sampleRate)
- Scelta voce salvata nelle preferenze: **Chiara (default)** per il personaggio femminile / Lorenzo
- Controllo velocità e pitch (supportati: `speed`, `pitch-shift`, `pitch-range`)
- **Emotion control**: neutral, gioia, tristezza, rabbia, paura, sorpresa, disgusto — si abbina al marker emozione di Iki

**Stato reale del modello (verificato novembre 2026) — punto aperto P0:**

| Aspetto | Stato |
|---------|-------|
| Progetto | `carbogninalberto/tiny-voca-it`, fork di `n4ze3m/tiny-voca`, Apache-2.0 |
| Parametri | 6.77M totali (modello voce 4.54M + vocoder 2.23M), ~27 MB in fp32 |
| Lingua | **Italiano** — front end eSpeak NG con stress, portato in JavaScript |
| Voci | Lorenzo (EM4, maschile) e Chiara (EF4, femminile), entrambe sintetiche |
| Maturita | **work in progress**: intelligibile e naturale nel ritmo, ma resta una lieve traccia metallica su alcune voci |
| **Pesi ONNX** | **esistono ma non sono su Hugging Face**: i due ONNX (21.4 MB ciascuno) sono serviti dal branch `gh-pages` del fork. Lo script di staging scarica invece i pesi **inglesi** (voci F2/M2) |
| **Browser** | il playground GitHub Pages funziona (9-12x real time in un thread wasm, ORT Web 1.20.1) |
| Distribuzione | **non pubblicata su npm** — il browser player del fork richiede asset scaricati a mano |
| **eSpeak NG** | front end fonetico, **GPL-3.0**, compilato in WebAssembly (npm `espeak-ng` 1.0.2). GPL-3.0 su un componente linkato e distribuito **e un vincolo di licenza** (§15.9) |

**Conseguenze per il progetto**: il TTS non e un componente pronto all’uso, e un blocco per la voce. Deve essere risolto prima della fase voce, scegliendo fra:

1. **Fork con pesi pubblicati** — contribuire o concordare la pubblicazione degli ONNX italiani (soluzione preferibile: e il modello giusto).
2. **Upstream inglese** — tiny-voca originale (F2/M2, 24 kHz, 18 MB, pesi pubblici): funziona subito ma parla inglese.
3. **Altro TTS italiano** — valutare alternative con pesi pubblici e licenza compatibile.

Nel frattempo la pipeline deve essere **progettata per essere sostituibile**: il TTS vive dietro un’interfaccia `TtsEngine` con i metodi `load()`, `speak(text)` (che emette frammenti) e `voices`. Cambiare modello non deve toccare la UI.

### STT – Whisper-tiny (P1)
- Attivazione solo quando l’utente registra
- Trascrizione locale
- Gestione errori (rumore, parlato poco chiaro)
- Mostrare trascrizione all’utente prima di inviare (opzionale)

### Messaggi vocali in chat

- Messaggi utente: audio originale + trascrizione
- Messaggi AI: audio TTS + testo
- **Bolla audio stile WhatsApp / Telegram**: play/pause, durata mm:ss live, waveform calcolato dal PCM reale, traccia trascinabile, marker di lettura, avanzamento evidenziato — specifica completa in §5.5.3
- Un solo audio in riproduzione per volta; avviare un messaggio ferma gli altri
- Riproduzione automatica per i messaggi del companion, coerente con il lip-sync
- Il file audio e persistito in IndexedDB: riproducibile offline
- Trascrizione espandibile dentro la bolla
- **Condizione di disponibilita**: la voce esiste solo se TTS e STT sono scaricati; senza, la chat testuale resta completa e funzionante (§5.5.3)

---

## 8. Sistema Conversazione e Gestione del Contesto

Questa sezione è il cuore del comportamento "che si ricorda". È stata riscritta rispetto alla v1: il contesto non è più "gli ultimi N messaggi", ma un **assemblaggio a 4 livelli** con budget in token, compressione rolling e riuso della KV cache.

Documento di implementazione con codice, schema e checklist: **`CONTEXT-MEMORY-MODULE-SPEC.md`**.

### 8.1 Principi

1. **La compressione protegge la qualità, non solo lo spazio.** Un companion con 40 messaggi in contesto non è un companion: la personalità si diluisce e le risposte diventano generiche. Comprimere serve a mantenere la conversazione *buona*.
2. **Il vincolo non è la finestra del modello.** Qwen2.5-0.5B dichiara `max_position_embeddings = 32768`, ma il limite reale su mobile è triplo:
   - **prefill**: il tempo per il primo token cresce linearmente con i token di contesto, a ogni turno;
   - **memoria KV**: 12 KB/token per Qwen2.5-0.5B (24 MB a 2k token) e **56 KB/token** per Qwen3-0.6B (112 MB a 2k token) — 4,6× in più;
   - **qualità**: oltre ~2-3k token il guadagno è marginale.
3. **Il contesto è un budget, non un buffer.** Si conta in token con il tokenizer del modello, mai in numero di messaggi.
4. **Nessuna dipendenza esterna per la gestione del contesto.** Il modulo è interno (vedi §14).

### 8.2 System prompt (L0)

Il personaggio deve avere una personalità coerente e calda.
Esempio di base (da personalizzare):

```ts
Sei [NomePersonaggio], una ragazza italiana di 22 anni, dolce, un po' teasing, empatica e giocosa.
Parli in italiano naturale e colloquiale.
Ricordi le cose importanti dette dall'utente.
Non sei un'assistente generica: sei una compagna di conversazione.
Rispondi in modo naturale, non troppo lungo, con personalità.
Non sei un professionista: su questioni di salute, medicina o psicologia,
non dare consigli, ma ascolta e suggerisci di parlare con uno specialista.
Se l utente parla di un momento molto difficile, sii vicina con delicatezza
e non chiudere il discorso con una frase generica.
Quando appropriato, suggerisci un'emozione (es. [smile], [shy], [laugh]…).
```

Regole sul system prompt:

- **mai troncato** e **mai compresso**: è il livello L0, sempre presente in ogni richiesta;
- contiene il formato dell'output (testo + marker emozione), che il parser usa per pilotare Iki;
- è il **prefisso stabile** della KV cache: se cambia, la cache va invalidata (§8.8);
- la versione attiva del prompt può dipendere dal personaggio, dal tono corrente e dal memory bank.
- **valori di default del personaggio**: eta **22 anni**, voce **Chiara** (EF4, femminile), lingua italiana, tono dolce e giocoso

### 8.3 Architettura del contesto a 4 livelli

| Livello | Contenuto | Token | Refresh | Persistenza |
|---------|-----------|-------|---------|-------------|
| **L0** System prompt | personalità, regole, formato risposta | 200-280 | statico | config personaggio |
| **L1** Memory bank | fatti strutturati (nome, preferenze, progetti, confini) | 150-250 | ogni ~8 turni | IndexedDB, permanente |
| **L2** Rolling summary | riassunto narrativo dei messaggi archiviati | 180-280 | ogni ~12 messaggi archiviati | IndexedDB |
| **L3** Finestra recente | ultimi 10-14 messaggi verbatim | 800-1100 | continuo | IndexedDB |

Prompt finale, **in quest'ordine** (dal più stabile al più volatile):

```ts
<|im_start|>system
{L0}

## Cosa ricordo di te
{L1 — fatti strutturati}

## Dove eravamo rimasti
{L2 — riassunto}

{L3 — messaggi recenti verbatim}
<|im_end|>
```

L'ordine è vincolante: serve alla qualità dell'attenzione e alla gestione della cache (§8.8).

### 8.4 Budget e parametri

| Parametro | Valore | Note |
|-----------|--------|------|
| `CONTEXT_BUDGET_TOKENS` | `2048` | somma di tutto il prompt (3072 hard cap) |
| `COMPACT_THRESHOLD` | `0.75` | compatta al 75% del budget |
| `KEEP_RECENT_MESSAGES` | `12` | L3 verbatim (10-14) |
| `KEEP_SYSTEM_MESSAGES` | `true` | L0 non viene mai troncato |
| `SUMMARY_MAX_TOKENS` | `280` | lunghezza massima del riassunto |
| `SUMMARY_TARGET_TOKENS` | `200` | obiettivo 150-250 |
| `ARCHIVE_TRIGGER_MESSAGES` | `12` | messaggi archiviati prima di riassumere |
| `ARCHIVE_TRIGGER_TOKENS` | `600` | alternativa per messaggi lunghi |
| `MEMORY_FACTS_MAX` | `20` | fatti vivi nel memory bank |
| `MEMORY_REFRESH_EVERY` | `8` | turni fra due estrazioni |
| `REBUILD_SUMMARY_EVERY` | `3` | ogni 3° refresh, rebuild dalle fonti |
| `CHARS_PER_TOKEN_FALLBACK` | `3.6` | euristica italiana, solo fallback |

I valori di questa tabella sono **canonici**: sono la fonte di verità per il modulo di contesto e devono restare allineati alla tabella omonima di `CONTEXT-MEMORY-MODULE-SPEC.md` §3. Se una richiesta futura impone di modificarli, modificarli in entrambi i documenti.

**Conteggio token**: usare il tokenizer del modello (`tokenizer.json`, ~7 MB), **già scaricato** con i pesi: non è un costo aggiuntivo. `gpt-tokenizer`/`js-tiktoken` usano una BPE diversa da Qwen e sbagliano del 10-20%: vanno evitati. Fallback: `ceil(len / 3.6)`, più realistico di `len/4` per l'italiano. Aggiungere 4 token di overhead per messaggio (special tokens + role marker).

### 8.5 L3 — Sliding Window (P0)

La tecnica base: system prompt + ultimi N messaggi, il resto esce dal contesto.

- il taglio avviene **sempre su un confine di turno**: mai un messaggio utente senza la sua risposta;
- i messaggi archiviati **non si buttano**: restano in IndexedDB, così L2 può ricostruirli;
- L0 non viene mai troncato;
- il conteggio è in token, non in messaggi.

### 8.6 L2 — Rolling Summary (P1)

Quando i messaggi archivati superano la soglia, si genera un riassunto e lo si inietta come blocco `system` sintetico. Il riassunto gira in **background** (§8.9), mai sul percorso critico.

Prompt di riassunto per modelli piccoli — tre requisiti che contano sui 0.5B: **"scrivi SOLO il riassunto"** (evita il preambolo che inquina il contesto), **"non inventare"** (riduce le allucinazioni), **limite in parole e non in token** (i modelli piccoli contano male i token).

```ts
Sei un riassuntore. Leggi la conversazione e produci un riassunto in italiano.

Scrivi SOLO il riassunto, massimo 180 parole. Non aggiungere commenti.

Mantieni, se presenti:
- come si chiama l'utente e come preferisce essere chiamato
- le sue preferenze e i suoi gusti
- i fatti concreti che ha detto (lavoro, studio, famiglia, salute)
- le decisioni già prese
- gli argomenti ancora aperti
- il tono emotivo della conversazione

Non inventare. Se un'informazione non c'era, non scriverla.

CONVERSAZIONE:
{testo}
```

**Drift**: il riassunto che si degrada a ogni generazione è il difetto strutturale del metodo. Tre contromisure:

1. **Rebuild periodico dalle fonti**: ogni `REBUILD_SUMMARY_EVERY` refresh il riassunto si rigenera dai *messaggi originali archiviati*, non dal riassunto precedente. Interrompe la catena di degradazione.
2. **Formato a slot**: intestazioni fisse (`## Chi è`, `## Cosa stiamo facendo`, `## Aperto`) — ogni refresh sostituisce lo slot, non si accumula.
3. **I fatti duri non stanno nel riassunto**: nome, scadenze e preferenze vivono nel memory bank L1, che non viene mai ri-generato. Il riassunto fa solo narrazione.

### 8.7 L1 — Memory Bank (P2)

Il riassunto è narrativo e volatile; il memory bank è **strutturato e persistente**. È il livello che permette al companion di ricordare davvero.

- **Schema**: `id`, `category` (identity / preference / project / event / boundary), `key`, `value`, `confidence`, `source` (rule / llm / user), `createdAt`, `lastSeenAt`, `pinned`, `status` (active / superseded / archived).
- **Estrazione ibrida**: prima regole deterministiche (alta precisione, zero allucinazione: *"mi chiamo X"*, *"mi piace Y"*, *"studio/lavoro a Z"*, *"esame/consegna il ..."*), poi LLM per il resto.
- **Formato a linee, non JSON**: su 0.5B il JSON produce virgolette mancanti e chiavi inventate; il formato `FATTO | categoria | chiave | valore` ha una sola chance di errore per riga e una riga malformata si scarta senza invalidare il resto.
- **Consolidamento**: dedup per `key`, la confidence sale a ogni conferma, i fatti superati passano a `superseded`.
- **Decadimento**: confidence che cala con l'inattività, archivio a 90 giorni, i fatti `pinned` non decadono.
- **Conferma utente**: un fatto di origine LLM può essere confermato dall'utente → diventa `pinned`. È il segnale di qualità più forte disponibile.
- **UX**: badge "ricorda N cose di te" → pannello con i fatti, editabili e cancellabili.
- **Privacy**: la memoria è il dato più sensibile dell'app. Esportabile, importabile, cancellabile con un comando; di default non finisce in nessun backup cloud. Va dichiarato nel README.

### 8.8 Riuso della KV cache ed epoche di prefisso (P0)

transformers.js v4 espone `DynamicCache` e l'opzione `past_key_values`: passando la stessa cache a ogni turno, il modello **ricodifica solo i token nuovi** invece di l'intera conversazione. Il guadagno è reale, ma c'è un vincolo che va progettato, non scoperto a runtime:

**La cache è posizionale, non verificata sul contenuto.** Nel codice, `input_ids` viene tagliato a partire da `past_length` senza controllare che i token in cache corrispondano a quelli del nuovo prompt. Se il prefisso cambia — system prompt, memory bank o riassunto — la cache invecchia ma viene comunque usata, e il risultato è **corretto in modo silenzioso**.

Soluzione: **epoche di prefisso**.

- si calcola un hash del testo di L0 + L1 + L2 a ogni turno;
- se l'hash cambia → `cache.dispose()` e nuova `DynamicCache`;
- la finestra recente **non** entra nell'hash: cresce di continuo ma i suoi token vecchi restano identici, quindi la cache si estende naturalmente;
- dispose esplicito a fine sessione, su cambio pagina e su cambio personaggio.

Conseguenza progettuale: **ogni refresh del riassunto invalida la cache** e provoca un prefill completo. Il bilancio è però favorevole:

- senza rolling summary: prefill completo a ogni turno;
- con rolling summary: prefill completo solo ogni ~12 messaggi, e nei turni intermedi si codifica solo la coda.

**Il rolling summary vince perché comprime il lavoro, non solo i token.** Nessuna delle librerie valutate in §14 ragiona su questo aspetto.

### 8.9 Worker, code e priorità

Il riassunto è una generazione LLM: su mobile 5-20 secondi. Deve stare in un **worker** separato, fuori dal percorso critico.

- **un solo modello in memoria**: lo stesso worker serve chat e riassunti (due pipeline = 2× memoria);
- **code di priorità**: un messaggio utente in arrivo durante un riassunto ha sempre la precedenza; il riassunto si sospende o si abortisce;
- **serializzazione**: le chiamate alla pipeline non sono concurrency-safe, si accodano;
- **cache separate**: la cache della chat e quella del riassunto sono oggetti distinti.

### 8.10 Persistenza del contesto (IndexedDB)

Tabelle: `conversations`, `messages` (con `archived` boolean), `summaries` (con `sourceMessageIds` e `generation`), `memory_facts`, `settings`. `Dexie` 4.x (Apache-2.0) è adatto; il `tokenizer` va tenuto in memoria, non nel DB.

Azioni utente sulla conversazione (obbligatorie, ereditate dalla v1):

- **"Nuova conversazione"**: azzeramento del contesto attivo — svuota la finestra recente, il riassunto corrente e l'epoca della cache, ma **conserva il memory bank** (i fatti su di te sopravvivono alla nuova chat: è il comportamento atteso da un companion);
- **Esporta conversazione**: JSON con messaggi, riassunti e fatti citati, scaricabile dall'utente;
- **Cancella conversazione**: rimuove messaggi e riassunti di quella conversazione;
- **Cancella tutto**: rimuove conversazioni, fatti e cache — con conferma esplicita.

**Nota**: al primo avvio la cronologia non e vuota — i messaggi di onboarding (§5.5) sono turni di chat reali e fanno parte del contesto. Il memory bank, invece, parte vuoto: l'onboarding non estrae fatti, li raccoglie come normali messaggi.

Lo stato della cache KV va sempre invalidato (`dispose()`) su "nuova conversazione" e su "cancella tutto" (vedi §8.8).

Tabelle: `conversations`, `messages` (con `archived` boolean), `summaries` (con `sourceMessageIds` e `generation`), `memory_facts`, `settings`. `Dexie` 4.x (Apache-2.0) è adatto; il `tokenizer` va tenuto in memoria, non nel DB.

### 8.11 Streaming

- Preferire streaming dei token dal LLM quando possibile
- Aggiornare la bolla di chat in tempo reale
- Avviare il TTS non appena la frase è completa (o a fine risposta)

### 8.12 Checklist di accettazione (gestione del contesto)

- [x] Il prompt assemblato non supera mai `CONTEXT_BUDGET_TOKENS`, verificato con il tokenizer reale (e fallback euristico `chars / 3.6` nei test unitari)
- [x] Il taglio della finestra recente cade sempre all'inizio di un turno utente
- [x] Il system prompt (L0) è presente in ogni richiesta, mai troncato
- [x] I messaggi archiviati restano in IndexedDB e sono recuperabili
- [x] Il riassunto non contiene preamboli ("Ecco il riassunto:")
- [x] Un fatto estratto due volte non crea duplicati
- [x] Modificare un fatto o rinfrescare il riassunto invalida la KV cache (test automatico)
- [ ] Il companion ricorda il nome dell'utente dopo 30+ messaggi *(da verificare su conversazione lunga reale con Gemma 3 1B)*
- [ ] Il companion non si contraddice su un fatto già archiviato *(logica consolidamento testata; da validare in sessione lunga reale)*
- [x] Il rebuild periodico recupera i fatti persi col drift (testato con mock bridge su 3 generazioni)
- [x] "Cancella tutto" rimuove conversazioni, fatti e cache; la memoria è esportabile e reimportabile
- [x] Nessuna chiamata di rete per estrarre o riassumere

## 9. Persistenza e Offline

- **Modelli**: scaricati una volta e messi in Cache API / OPFS
- **Conversazioni**: IndexedDB (schema in sezione 8.10)
- **Preferenze utente**: localStorage (voce scelta, tema, volume, motore personaggio, ecc.)
- **Service Worker**: per PWA e caching asset statici
- **Storage persistente**: chiamare `navigator.storage.persist()` all avvio, altrimenti il browser puo evictare i 483 MB del modello (§15.5)
- Nessuna chiamata di rete dopo il primo caricamento (tranne se l’utente vuole aggiornare modelli)

---

## 10. Struttura Progetto Consigliata

```
offline-ai-companion/
├── public/
│   ├── models/                  # (opzionale) fallback locale
│   └── characters/              # personaggi .iki (default) / .livliv
├── src/
│   ├── main.ts
│   ├── App.tsx (o .ts)
│   ├── components/
│   │   ├── CharacterCanvas.tsx  # Player personaggio (Iki di default)
│   │   ├── Chat.tsx
│   │   ├── MessageBubble.tsx
│   │   ├── VoiceRecorder.tsx
│   │   └── InputBar.tsx
│   ├── ai/
│   │   ├── llm.ts               # Transformers.js wrapper
│   │   ├── tts.ts               # tiny-voca-it
│   │   ├── stt.ts               # Whisper-tiny
│   │   └── context/
│   │       ├── contextAssembler.ts  # assemblaggio L0..L3 + budget token
│   │       ├── tokenCounter.ts      # conteggio token (tokenizer Qwen)
│   │       ├── rollingSummary.ts    # riassunto rolling + anti-drift
│   │       ├── memoryBank.ts        # fatti strutturati (IndexedDB)
│   │       ├── prompts.ts           # prompt riassunto/estrazione
│   │       └── llmBridge.ts         # adattatore transformers.js
│   ├── worker/
│   │   ├── llm.worker.ts        # pipeline LLM + task in background
│   │   └── queue.ts             # serializzazione + code di priorita
│   ├── character/
│   │   ├── ikiPlayer.ts         # Implementazione default
│   │   └── livlivPlayer.ts      # Implementazione secondaria (opzionale)
│   ├── store/                   # stato conversazione
│   ├── styles/
│   └── utils/
├── index.html
├── vite.config.ts
├── package.json
└── README.md
```

---

## 11. Requisiti Non Funzionali

- **Performance**: 
  - Primo caricamento accettabile anche su mid-range phone
  - Risposte LLM ragionevolmente veloci su WebGPU
  - TTS quasi real-time
- **Dimensione** (pesi ONNX misurati sui repository `onnx-community`):
  - Qwen2.5-0.5B-Instruct: **q4f16 ≈ 483 MB** (q4 ≈ 786 MB, int8 ≈ 512 MB) + tokenizer ≈ 7 MB
  - Qwen3-0.6B-ONNX: q4f16 ≈ 570 MB, variante webgpu int4 ≈ 543 MB + tokenizer ≈ 9 MB
  - tiny-voca-it ≈ 9 MB
  - Whisper-tiny: ≈ 41 MB in int8 (encoder 10 + decoder_merged 31), ≈ 76 MB in fp16 — **non** i ~75 MB in fp32
  - Runtime + UI + Iki < 5-6 MB
  - **Memoria KV a runtime**: 12 KB/token (Qwen2.5-0.5B) o 56 KB/token (Qwen3-0.6B) → 24-112 MB a 2k token, da vincolare con il budget di contesto (§8.4)
- **Accessibilità**: supporto base a screen reader, contrasto sufficiente
- **Browser supportati**: matrice completa in **sezione 15.4** (attenzione: iOS Safari ha WebGPU solo da Safari 26)
- **Licenze**: tabella completa in **sezione 15.9**
- **Privacy**: tutto resta sul dispositivo

---

## 12. Fasi di Sviluppo Consigliate

1. **Scaffold Vite + layout mobile base**
2. **Integrazione LLM (Qwen) + chat testuale**
3. **Integrazione tiny-voca-it + riproduzione audio**
4. **Integrazione Iki + lip-sync base**
5. **Sistema emozioni (set target ispirato a Kujira)**
6. **Messaggi vocali (Whisper-tiny + MediaRecorder)**
7. **Persistenza + PWA**
7b. **Gestione del contesto**: sliding window + budget in token + riuso KV cache (P0)
7c. **Rolling summary** in worker + memory bank + pannello memoria (P1/P2)
8. **(Opzionale)** Supporto livliv come motore alternativo
9. **Polish UI/UX e micro-interazioni**

---

## 13. Note Finali per l’Implementazione

- Preferire sempre soluzioni leggere e progressive enhancement.
- Il personaggio deve sembrare “vivo” anche quando non parla (idle animations).
- La UI deve funzionare bene sia in portrait che in landscape (con priorità al portrait).
- Prevedere un sistema di fallback se WebGPU non è disponibile.
- Documentare chiaramente come aggiungere un nuovo personaggio `.iki` e come estendere le espressioni.
- Consultare la **sezione 15** prima di iniziare: contiene dipendenze con versioni verificate, configurazione, matrice browser e gestione degli errori.
- Il codice deve essere pulito, commentato e modulare per facilitare estensioni future.
- **Priorità all’indipendenza e all’estendibilità**: Iki è scelto come default principalmente perché permette di creare e personalizzare personaggi e espressioni **senza vincoli di licenza di terzi**. Molti personaggi livliv pronti (come Kujira) sono sotto licenza non commerciale (CC BY-NC-SA), mentre con Iki si resta completamente liberi anche in caso di uso commerciale futuro.

---

## 14. Gestione del Contesto: Strumenti Valutati e Scelta

Questa sezione risponde a una domanda ricorrente nella progettazione di questo progetto: **"esiste già una libreria che gestisce la compressione del contesto?"**

Risposta: **esistono, ma nessuna è adatta a un companion 100% offline con modello da 0.5B.** La raccomandazione è implementare il modulo internamente (~350-450 righe TypeScript), prendendo il *design* dalle librerie migliori e non il loro codice.

### 14.1 Panoramica

| Strumento | Versione | Licenza | Peso | Adatto? | Verdetto |
|-----------|----------|---------|------|---------|----------|
| `slimcontext` | 2.1.3 | MIT | 37 KB, 0 dipendenze | parziale | ispirazione sì, dipendenza no |
| `@lacspace/memory` | 1.0.0 | Lacspace Free 1.0 (**non OSI**) | 76 KB, 0 dipendenze | parziale | il più vicino, ma licenza da valutare |
| `contextkit` | 0.1.0 | MIT | GitHub only (**non su npm**) | no | non installabile |
| `@lokul/lokulmem` | 0.1.2 | MIT | **163 MB** (+web-llm) | no | solo riferimento di design |
| `mcp-memory-service` | 13.2.0 | Apache-2.0 | server Python | no | ottimo riferimento architetturale |
| `langchain` `SummarizationMiddleware` | 1.2.7 | MIT | +langgraph, zod | no | troppo pesante per il bundle |
| Chrome Summarizer API | Chrome 138+ | — | — | solo desktop | non su Android/iOS |

Dettaglio implementativo, codice e checklist: **`CONTEXT-MEMORY-MODULE-SPEC.md`**.

### 14.2 Valutazione singola

**`slimcontext`** — Trim + Summarize, BYOM. Espone `TrimCompressor` e `SummarizeCompressor`, entrambi con un modello iniettato che deve implementare `invoke()`; l'adattatore per transformers.js sono ~15 righe. L'unica dipendenza è zero, unpacked 37 KB. **Limiti**: nessuna persistenza, nessuna estrazione fatti, nessun budget in token oltre una soglia percentuale. L'ultima release è di settembre 2025 e i download settimanali sono nell'ordine delle decine: È un progetto quasi abbandonato. *Uso previsto*: copiarne la forma dell'API (`Compressor` + modello iniettato), non dipenderne.

**`@lacspace/memory`** — Il più vicino al nostro bisogno: `createMemory({ system, maxTokens, keepLast, keepSystem, countTokens, summarize })`, con `prune()` che piega l'overflow in un riepilogo e `snapshot()` per ispezionare lo stato. Espone anche `estimateMessageTokens` e `defaultCountTokens` (euristica `chars ÷ 4`, overhead 4 token/messaggio). **Limiti**: licenza "Lacspace Free Licence 1.0" — permissiva nella sostanza (equivalente a MIT) ma **non approvata OSI**, un dettaglio da valutare se il progetto dovesse diventare commerciale. Nessuna estrazione di fatti, nessun decadimento, nessuna persistenza. *Uso previsto*: copiare la forma dell'API `createMemory` e la costante di overhead.

**`contextkit`** — Strategia a 3 livelli ispirata a sistemi in produzione: micro-compact (gratis, taglia i risultati dei tool), auto-compact (riassume con l'LLM), circuit breaker. **Problema bloccante**: nonostante il README dica `npm install contextkit`, il pacchetto **non è pubblicato su npm** (404) e il repo ha una sola star e un solo commit recente. *Uso previsto*: il pattern a cascata con fallback, e il nome dei tre livelli.

**`@lokul/lokulmem`** — Architetturalmente il più interessante: layer di memoria *browser-native*, tre superfici `augment()` (recupera + inietta entro budget), `learn()` (estrae e scrive in IndexedDB), `manage()` (lista/cerca/modifica/pinna/esporta); lifecycle `extract → store → decay/reinforce → retrieve → inspect`, rilevazione delle contraddizioni, worker + IndexedDB, LLM-agnostic. **Problema**: 163 MB unpacked perché dipende da `@huggingface/transformers` **e** `@mlc-ai/web-llm` — si porta dietro un secondo runtime LLM che nel nostro caso è già transformers.js. Inoltre è v0.1.2 con ~9 download settimanali. *Uso previsto*: il ciclo `augment/learn/manage`, il decay/reinforce e il rilevamento delle contraddizioni.

**`mcp-memory-service`** — Backend di memoria per pipeline di agenti: REST + MCP + OAuth + CLI + dashboard, grafo della conoscenza, `sqlite-vec`, consolidazione autonoma, Apache-2.0, in sviluppo attivo (v13.2.0). **Problema**: è un server Python (FastAPI, `requires-python >=3.11`) self-hosted: incompatibile con il requisito P0 "zero server" e con "nessuna chiamata di rete dopo il primo caricamento". *Uso previsto*: la separazione fra memoria di sessione e memoria consolidata, e l'idea di consolidazione autonoma.

**`langchain` `SummarizationMiddleware`** — Esiste ed è ben fatto: `maxTokensBeforeSummary`, `messagesToKeep`, `trimTokensToSummarize`, `summaryPrompt` personalizzabile, `summaryPrefix`, `tokenCounter` custom, e mantiene insieme le coppie AI/Tool. **Problema**: nel v1 vive in `langchain` e tira `@langchain/langgraph` + `zod`; per un'app browser da ~5 MB è un peso sproporzionato. *Uso previsto*: l'idea di `tokenCounter` iniettabile e la conservazione dei blocchi funzionali insieme.

**Chrome Summarizer API / session compacting** — È l'unico approccio *di sistema* al problema, e ufficialmente documentato: `Summarizer.create()` per riassumere, `LanguageModel.create({ initialPrompts })` per riaprire la sessione con i riassumi come `initialPrompts`, che **non vengono mai evictati** dal browser (a differenza dei messaggi in overflow). Esiste anche l'evento `contextoverflow` per avvisare prima dell'eviction. **Limite decisivo per noi**: le API built-in con foundation model funzionano **solo su desktop** (Windows/macOS/Linux/ChromeOS), con requisiti hardware (≥4 GB VRAM o ≥16 GB RAM, 22 GB di spazio libero). **Non sono disponibili su Chrome per Android o iOS**, cioè sul target mobile del progetto. *Uso previsto*: il principio dell'**ancoraggio** — il riassunto sta in un blocco iniziale che non viene mai sfrattato — che è esattamente la nostra L1/L2.

### 14.3 Cosa prendere da ciascuno

| Da | Cosa prendere |
|----|---------------|
| `slimcontext` | l'API `Compressor` con modello iniettato via `invoke()` |
| `@lacspace/memory` | il modello `createMemory({ keepLast, keepSystem, summarize, countTokens })` e l'overhead di 4 token/messaggio |
| `contextkit` | la gerarchia a 3 livelli e il fallback a cascata |
| `@lokul/lokulmem` | il ciclo `augment()` / `learn()` / `manage()`, il decay/reinforce, il rilevamento delle contraddizioni |
| `mcp-memory-service` | la separazione fra memoria di sessione e memoria consolidata |
| Chrome built-in AI | il principio di **ancoraggio** del riassunto |
| `langchain` | il `tokenCounter` iniettabile e la conservazione dei blocchi funzionali insieme |

### 14.4 Decisione

- **Nessuna dipendenza runtime** per la gestione del contesto: il modulo è interno, in `src/ai/context/`.
- Unica dipendenza utile ammessa: `Dexie` 4.x (Apache-2.0) per IndexedDB.
- Se in futuro servisse un backend di memoria condivisa, `mcp-memory-service` è il candidato più solido lato server — ma è un progetto separato, non una feature di questa app.


---

## 15. Ambiente di Sviluppo, Dipendenze e Matrice Browser

Sezione operativa: tutto quello che serve per **aprire un editor e scrivere la prima riga** senza dover prendere decisioni al volo.

### 15.1 Prerequisiti

| Requisito | Versione | Note |
|-----------|----------|------|
| Node.js | >= 20.11 LTS | richiesto da Vite 8 |
| npm | >= 10 | o pnpm/bun, indifferentemente |
| Browser di sviluppo | Chrome/Edge 113+ | WebGPU attivo per lo sviluppo |
| Git | qualsiasi | — |

**Nessun server, nessun database, nessun account cloud.** Il progetto si developpa interamente in locale.

### 15.2 package.json

`
{
  "name": "offline-ai-companion",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@huggingface/transformers": "4.3.2",
    "@ikijs/engine": "0.13.1",
    "@ikijs/format": "0.13.0",
    "dexie": "4.4.7",
    "preact": "11.2.0"
  },
  "devDependencies": {
    "@preact/preset-vite": "2.10.6",
    "typescript": "5.9.3",
    "vite": "8.4.1",
    "vitest": "5.1.2"
  }
}
`

Versioni verificate su npm (dicembre 2026). **`@huggingface/transformers` deve essere v4 o superiore**: la v3 non espone `DynamicCache`, necessario al riuso della KV cache (§8.8).

**Nota su `typescript`**: la 7.0.2 e la versione corrente, ma il progetto resta sulla **5.9.3** — ecosystem di plugin e tooling ancora piu stabili. Si valuta la major al prossimo refresh.

**Nota su `@vitejs/plugin-pwa`**: non e incluso perche i modelli si scaricano a runtime e il service worker deve solo cacheare l'app shell. Se si vuole il PWA completo, il plugin si aggiunge in un secondo momento — la struttura e gia predisposta (vedi §9).

### 15.3 Configurazione di base

**vite.config.ts** — tre cose non negoziabili:

`
import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

export default defineConfig({
  plugins: [preact()],
  worker: {
    format: 'es',        // necessario per i worker con import
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          transformers: ['@huggingface/transformers'],
        },
      },
    },
  },
})
`

- `worker.format: 'es'` — senza, il worker LLM non puo importare i moduli;
- `optimizeDeps.exclude` — transformers.js e onnxruntime-web non devono essere pre-bundled da Vite: rompono i worker e i path degli asset WASM;
- il chunk `transformers` va separato: pesa qualche centinaio di KB di glue e non serve nel bundle iniziale.

**tsconfig.json** — minimo:

`
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable", "WebWorker"],
    "jsx": "react-jsx",
    "jsxImportSource": "preact",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "types": ["vite/client"]
  },
  "include": ["src"]
}
`

`lib` include `WebWorker` perche worker e main thread hanno tipi diversi (l'uno ha `self`, l'altro `window`): senza, TypeScript si arrabbia su ogni `postMessage`.

**vitest.config.ts**:

`
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
`

### 15.4 Matrice dei browser

Dati **caniuse** (dicembre 2026) per WebGPU, la feature che decide la resa:

| Browser | WebGPU | Note |
|---------|--------|------|
| Chrome desktop | **113+** | supporto pieno, target di sviluppo |
| Edge desktop | **113+** | allineato a Chrome |
| Chrome Android | **158+** | supporto recente |
| Safari iOS | **26+** | il supporto e arrivato tardi e non e completo |
| Safari desktop | **26+** | supporto parziale |
| Firefox | dietro flag (`dom.webgpu.enabled`) | non usabile in produzione |
| Samsung Internet | **24+** | ok |

**Il punto critico**: **iOS Safari ha WebGPU solo da Safari 26**. Tutto ilVersions precedente — cioe la maggior parte degli iPhone in circolazione — **non ha WebGPU**. E i browser senza WebGPU non possono eseguire l'LLM su GPU.

Cosa significa per il progetto, in pratica:

1. **Il fallback WASM e il percorso obbligatorio su iOS**, non un extra. Su iOS l'LLM gira su WASM/WASM-SIMD, che e significativamente piu lento: il tempo per il primo token va da ~1-2 secondi a decine di secondi.
2. **Il detection del device e UI, non solo logica**: all'avvio si rileva WebGPU e si comunica all'utente cosa aspettarsi ("il tuo browser non ha WebGPU: le risposte saranno piu lente"). Meglio dirlo che farlo soffrire in silenzio.
3. **Su iOS conviene un modello piu piccolo**: q4 o int8 invece di q4f16, e un budget di contesto ridotto (visto che la KV cache di Qwen3-0.6B e 4,6 volte piu pesante, §8.1).

### 15.5 Storage: chiedere la persistenza

**Punto critico, spesso dimenticato**: i browser possono **evictare** i dati di un sito quando lo spazio scarseggia. Con 483 MB di modello piu la cronologia, un utente potrebbe trovarsi il modello sparito e dover riscaricarlo.

La difesa e una riga, da chiamare **all'avvio**, non al momento del download:

`
// da eseguire all'avvio dell'app, idealmente al primo lancio
if (navigator.storage?.persist) {
  const persisted = await navigator.storage.persist()
  if (!persisted) {
    // l'app funziona, ma i dati possono essere evictati: avvisare l'utente
    // e suggerire l'installazione come PWA
  }
}
`

La persistenza e supportata ovunque (Chrome 55+, Safari 15.2+, Firefox 57+) e va richiesta in un contesto sicuro (HTTPS). Su iOS la PWA installata ha regole di eviction piu favorevoli: **e un motivo in piu per installare l'app come PWA**.

Nello stesso startup si chiama anche `navigator.storage.estimate()` per mostrare lo spazio libero (§5.5.10).

### 15.6 Strategia di test

| Livello | Cosa copre | Strumento | Quando |
|---------|-----------|-----------|--------|
| **Unit** | tokenCounter, memoryBank, rollingSummary, contextAssembler | vitest | continuo |
| **Integrazione** | flusso completo di un turno: prompt → generazione → parsing → persistenza | vitest + modello finto | continuo |
| **Reale** | il modulo su Qwen reale in browser | script manuale | prima del rilascio |
| **End-to-end** | onboarding completo, download, prima chat | Playwright | prima del rilascio |

**Il modello finto e essenziale**: i test non devono scaricare 483 MB. Si inietta un `LlmBridge` finto che restituisce risposse prefissate, e si verifica la logica. Il modulo di contesto e dove servono i test veri, perche e logica pura e testabile senza modello.

**Il test che non si deve saltare**: un test che simula 40 messaggi e verifica che il prompt assemblato resti sotto budget, che il taglio cada su un confine di turno e che la cache venga invalidata quando il riassunto cambia. Sono i tre punti dove un bug non si vede ma si sente.

### 15.7 Criteri di completamento per fase

Ogni fase della sezione 12 ha un criterio oggettivo:

| Fase | Criterio di completamento |
|------|--------------------------|
| 1 — Scaffold | `npm run dev` apre l'app, il personaggio si muove in idle |
| 2 — LLM | una risposta testuale arriva in chat, sotto i 10 s su Chrome desktop |
| 3 — TTS | la voce si sente e la bolla audio ha durata e waveform |
| 4 — Iki | il lip-sync segue l'audio, le espressioni cambiano |
| 5 — Emozioni | il marker del modello produce l'espressione giusta |
| 6 — STT | una registrazione vocale viene trascritta e inviata |
| 7 — Persistenza + PWA | chiusa e riaperta, la chat e li; l'app funziona offline |
| 7b — Contesto | il prompt resta sotto budget, i fatti sopravvivono a 30 messaggi |
| 7c — Riassunto + memoria | il companion ricorda il nome dopo 40 messaggi; il pannello Componenti scarica |
| 8 — livliv | motore alternativo attivabile (opzionale) |
| 9 — Polish | micro-interazioni, tema chiaro/scuro, accessibilita |

### 15.8 Gestione degli errori e dell'output anomalo

Il modello da 0.5B produce cose strane. Serve una normalizzazione esplicita, non una fiducia cieca.

**Normalizzazione della risposta** (prima di mostrarla):

| Problema | Rilevamento | Azione |
|----------|-------------|--------|
| Marker emozione malformato | regex non allineata | scarta il marker, tieni `neutral` |
| Testo vuoto o solo spazi | lunghezza < 2 | rigenera una volta, poi messaggio di fallback |
| Ripetizione degenerata | stessa frase 3+ volte | taglia alla ripetizione, tieni la prima |
| Marker dentro il testo | posizione non valida | rimuovi il marker dal testo |
| HTML o script | presenza di tag | rimuovi, mostra come testo |
| Prompt leak (eco del system prompt) | somiglianza alta con L0 | scarta e rigenera |

**Interruzione della generazione**: l'utente deve poter fermare la risposta a meta. In transformers.js si usa uno stopping criteria personalizzato che controlla un flag su un worker terminate: la generazione si ferma al token successivo e la risposta parziale resta valida. Il testo gia generato viene comunque salvato in chat — una risposta a meta e informazione, non un errore.

**Errori globali**: ogni operazione che puo fallire (download, generazione, TTS, persistenza) ha un percorso di fallback esplicito nella UI. Nessuna promise non gestita: un `unhandledrejection` deve portare a uno stato visibile, non a una schermata bianca.

### 15.9 Licenze dei componenti

Verificata, per il progetto che potrebbe diventare commerciale:

| Componente | Licenza | Note |
|-----------|---------|------|
| `@huggingface/transformers` | Apache-2.0 | ok |
| Qwen2.5-0.5B-Instruct (pesi) | Apache-2.0 | ok, uso commerciale consentito |
| Qwen3-0.6B (pesi) | Apache-2.0 | ok |
| `@ikijs/engine` + `@ikijs/format` | MIT | scelta deliberata per il default |
| `tiny-voca-it` (fork italiano) | Apache-2.0 | ma pesi non pubblici: vedi §7 |
| `Dexie` | Apache-2.0 | ok |
| `Preact` | MIT | ok |
| `Vite` / `Vitest` / `TypeScript` | MIT / MIT / Apache-2.0 | tooling |
| Whisper (pesi, opzionale) | MIT | ok |
| `espeak-ng` (front end fonetico TTS) | **GPL-3.0** | **vincolo**: componente linkato e distribuito. Da valutare prima di una distribuzione commerciale |
| Personaggi `livliv` (secondario) | **CC BY-NC-SA** | **non commerciale**: vedi §6 |

**Riepilogo**: i personaggi `livliv` sono l unica licenza non commerciale (motore secondario opzionale), e `espeak-ng` (GPL-3.0) e il vincolo da valutare per il TTS. Il default `Iki` e i modelli LLM sono tutti MIT/Apache-2.0, quindi il progetto resta commercialmente libero — **a patto di risolvere il TTS**.


---

**Fine delle specifiche.**

Questo documento contiene tutto ciò che è stato discusso e definito fino a questo momento.  
Può essere usato direttamente come prompt di sistema / specifica tecnica per generare il progetto con un LLM.
