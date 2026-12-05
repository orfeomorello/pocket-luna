# Gestione del Contesto e Memoria — Specifica di Implementazione

> **Documento di implementazione**
> Progetto: Offline AI Companion (100% offline, mobile-first, in-browser LLM)
> Ambito: come il progetto gestisce il contesto del LLM quando la conversazione cresce
> Documento fratello: `OFFLINE-AI-COMPANION-SPEC-v2.md` (sezione 8 = contratto architetturale; questo documento = livello implementativo con codice)
> Stato: **Implementato in `src/ai/context/` (v0.1.0, dicembre 2026)** — aggiunti: verifica `cachedTokenIds` token-per-token nel worker, `normalizeAlternatingRoles()` per Gemma 3, e reset cache per-turno su modelli a cache ibrida (`gemma3_text`).

---

## 0. Istruzioni per chi implementa (leggi prima di scrivere codice)

### 0.1 Quale file sei

Questo è il **contratto implementativo del modulo di gestione del contesto**. Copre una sola area del progetto: il codice in `src/ai/context/`. Il file fratello `OFFLINE-AI-COMPANION-SPEC-v2.md` copre l'intera app (UI, personaggio, voce, persistenza): leggilo per il quadro d'insieme, ma **non implementare tutto quello da qui**.

### 0.2 Cosa devi produrre esattamente

Questi file, in TypeScript, senza dipendenze esterne salvo `Dexie` (IndexedDB):

| File | Responsabilita |
|------|----------------|
| `src/ai/context/types.ts` | `Message`, `MemoryFact`, `FactCategory`, budget e tipi di livello |
| `src/ai/context/tokenCounter.ts` | conteggio token con il tokenizer Qwen + fallback euristico |
| `src/ai/context/memoryBank.ts` | estrazione ibrida (regole + LLM), consolidamento, decadimento, CRUD |
| `src/ai/context/rollingSummary.ts` | trigger di archiviazione, generazione riassunto, rebuild anti-drift |
| `src/ai/context/contextAssembler.ts` | assemblaggio L0..L3, budget, epoche di prefisso, gestione cache |
| `src/ai/context/prompts.ts` | i testi dei prompt (riassunto, estrazione fatti), versionati |
| `src/ai/context/llmBridge.ts` | adattatore transformers.js: `generate`, `summarize`, `countTokens` |

Poi i test in `src/ai/context/__tests__/` per i quattro moduli con logica (tokenCounter, memoryBank, rollingSummary, contextAssembler).

### 0.3 Scelte da NON reinventare

Le seguenti decisioni sono gia verificate e deliberate. **Non sostituirle** con alternative equivalenti:

- **Formato a linee `FATTO | categoria | chiave | valore`** per l'estrazione fatti, **non JSON**: su un modello da 0.5B il JSON genera chiavi inventate e virgolette mancanti (§6).
- **Epoche di prefisso**: la KV cache va invalidata con `dispose()` quando cambia l'hash di L0+L1+L2. La cache e posizionale, non verificata sul contenuto: non invalidarla corrompe l'output in silenzio (§9).
- **Rebuild del riassunto dalle fonti** ogni 3 refresh, per fermare il drift (§5).
- **Regole deterministiche prima dell'LLM** nell'estrazione fatti: alta precisione, zero allucinazione (§6).
- **Contare i token con il tokenizer Qwen**, non con `js-tiktoken`/`gpt-tokenizer`: BPE diversa, errore 10-20% (§7).

### 0.4 Ordine di esecuzione

Implementa seguendo la roadmap di §13, fase per fase: ogni fase e autosufficiente e testabile.
Poi verifica con la checklist di §11 (12 voci): e il criterio di accettazione del modulo.

### 0.5 Vincoli non negoziabili

- **Zero chiamate di rete**: estrazione e riassunto girano in locale.
- **Un solo modello in memoria**: il worker serve chat e riassunti, mai due pipeline.
- **Il riassunto non blocca la chat**: gira in background, la risposta all'utente ha la precedenza (§8).
- **Privacy**: la memoria e il dato piu sensibile; deve essere esportabile, importabile e cancellabile con un comando.

### 0.6 Dove trovare cosa

| Se cerchi... | Vai a |
|--------------|--------|
| il codice di riferimento | §6, §7, §9, §10 di questo documento |
| lo schema dei dati | §6 (MemoryFact) e §10 (tabelle IndexedDB) |
| i prompt pronti da usare | §5 (riassunto) e §6 (estrazione fatti) |
| i parametri e i valori | §3 di questo documento e §8.4 della spec v2 (stessa tabella) |
| il perche delle scelte | §1, §2 e §9 di questo documento |
| il confronto con le librerie | §12 di questo documento e §14 della spec v2 |
| il contesto architetturale | §8 della spec v2 |

---

## 0.7 Verdetto in breve

**Risposta alla domanda «c'è già uno strumento che affronta il problema?»**

No, non c'è una libreria adatta *così com'è*. Esistono cinque progetti che coprono il problema, ma **nessuno** è un buon fit per un companion 100% offline con modello da 0.5B:

| Libreria | Perché non è il fit giusto |
|----------|---------------------------|
| `slimcontext` | Solo trim + summarize. Nessuna persistenza, nessuna estrazione fatti. Ottima ispirazione di API, zero dipendenze. |
| `@lacspace/memory` | Sliding window + riassunto iniettato: è il più vicino. **Ma** licenza non-OSI e zero feature di memoria. |
| `contextkit` | **Non è pubblicato su npm** (`npm i contextkit` → 404). Solo GitHub, 1 star. |
| `@lokul/lokulmem` | Architetturalmente il più interessante (estrazione + retrieval in IndexedDB), ma **163 MB unpacked** e dipende da web-llm + transformers: si porta dietro un secondo runtime LLM. |
| `mcp-memory-service` | Server Python. Incompatibile con il requisito P0 «zero server». Ottimo come *riferimento architetturale*. |

**Raccomandazione**: implementare il modulo internamente (~350–450 righe TypeScript). I pattern sono semplici e l'integrazione è banale; il valore delle librerie è nel *design*, non nel codice. Il dettaglio comparativo è in `OFFLINE-AI-COMPANION-SPEC-v2.md` §14.

**Il punto più importante che emerge dall'analisi** (e che nessuna delle librerie copre bene): il riuso della KV cache offerto da transformers.js v4 è **posizionale, non verificato sul contenuto**. Cambiare il prefisso del prompt senza buttare la cache produce output corrotti, in modo silenzioso. Questo crea un vincolo di progettazione reale tra sliding window, rolling summary e cache — dettagliato in §9.

---

## 1. Perché la compressione serve davvero (e non per la finestra)

Il modello dichiara `max_position_embeddings = 32768` (Qwen2.5-0.5B). **Non è il vincolo.** Il vincolo reale è triplo.

### 1.1 Prefill (latenza di risposta)

Il tempo per il primo token è proporzionale ai token di contesto. Ogni 500 token in più si paga a ogni turno. Su WebGPU mobile un contesto da 2k token è già percepibile; da 8k diventa fastidioso.

### 1.2 Memoria della KV cache

Calcolata dalla config reale del modello (2 tensor K+V per layer, fp16):

| Modello | Layer | KV head | head_dim | KV per token | 2048 tok | 4096 tok | 8192 tok |
|---------|-------|---------|----------|--------------|----------|----------|----------|
| Qwen2.5-0.5B-Instruct | 24 | 2 | 64 | **12 KB** | 24 MB | 48 MB | 96 MB |
| Qwen3-0.6B | 28 | 8 | 64 | **56 KB** | 112 MB | 224 MB | 448 MB |

Qwen3-0.6B ha **4,6× la KV cache per token** di Qwen2.5-0.5B (8 head KV contro 2). Su un telefono da 6 GB di RAM la differenza è tra «funziona» e «viene ucciso dal sistema». Se si sceglie Qwen3, il budget di contesto va dimezzato rispetto a Qwen2.5.

### 1.3 Qualità del contatto

Un companion con 40 messaggi in contesto non è un companion: la personalità si diluisce, il modello ricorda a metà, le risposte diventano generiche. La compressione serve a **proteggere la qualità della conversazione**, non solo a stare nei limiti.

---

## 2. Architettura a 4 livelli

```ts
┌──────────────────────────────────────────────────────────────┐
│  L0  SYSTEM PROMPT           200-280 tok   (statico)         │
│      personalità, regole, formato risposta, marker emozione  │
├──────────────────────────────────────────────────────────────┤
│  L1  MEMORY BANK             150-250 tok   (refresh raro)    │
│      fatti strutturati e persistenti (nome, preferenze,      │
│      progetti, stato relazionale)                            │
├──────────────────────────────────────────────────────────────┤
│  L2  ROLLING SUMMARY         180-280 tok   (refresh mediore) │
│      riassunto narrativo dei messaggi archiviati             │
├──────────────────────────────────────────────────────────────┤
│  L3  FINESTRA RECENTE        800-1100 tok  (continuo)        │
│      ultimi 10-14 messaggi verbatim                          │
└──────────────────────────────────────────────────────────────┘
         + RISERVA OUTPUT 250-400 tok
```

Il **prompt finale** inviato al modello è, in quest'ordine:

```ts
<|im_start|>system
{livello 0}

## Cosa ricordo di te
{livello 1 — fatti strutturati}

## Dove eravamo rimasti
{livello 2 — riassunto}

{messaggi recenti verbatim}
<|im_end|>
```

**Ordine vincolante**: dal più stabile al più volatile. Serve sia per la qualità dell'attenzione (il modello pesa meglio i fatti recenti) sia per la gestione della cache (§9).

---

## 3. Budget e parametri

Soft cap raccomandato per il prompt: **2048 token** (Qwen2.5-0.5B). Hard cap: 3072. Oltre, il guadagno di qualità è marginale e il costo di prefill resta lineare.

| Parametro | Valore | Note |
|-----------|--------|------|
| `CONTEXT_BUDGET_TOKENS` | `2048` | somma di tutto il prompt |
| `COMPACT_THRESHOLD` | `0.75` | compatta quando il prompt supera il 75% del budget |
| `KEEP_RECENT_MESSAGES` | `12` | L3 verbatim (10–14) |
| `KEEP_SYSTEM_MESSAGES` | `true` | L0 non viene mai compresso |
| `SUMMARY_MAX_TOKENS` | `280` | lunghezza massima del riassunto |
| `SUMMARY_TARGET_TOKENS` | `200` | lunghezza obiettivo (150–250) |
| `ARCHIVE_TRIGGER_MESSAGES` | `12` | messaggi archiviati prima di riassumere |
| `ARCHIVE_TRIGGER_TOKENS` | `600` | in alternativa, per messaggi lunghi |
| `MEMORY_FACTS_MAX` | `20` | fatti vivi nel memory bank |
| `MEMORY_REFRESH_EVERY` | `8` | turni fra un'estrazione fatti e la successiva |
| `REBUILD_SUMMARY_EVERY` | `3` | ogni 3° refresh il riassunto si ricostruisce dalle fonti |
| `CHARS_PER_TOKEN_FALLBACK` | `3.6` | euristica per l'italiano, usata solo se il tokenizer non è pronto |

Questi valori **corrispondono** alla tabella dei parametri di `OFFLINE-AI-COMPANION-SPEC-v2.md` §8.4. Modificandoli, modificarli in entrambi i documenti.

---

## 4. Livello L3 — Sliding Window (P0)

La tecnica base: si tiene il system prompt + gli ultimi N messaggi, il resto cade.

### Regole

1. Il system prompt (L0) **non** viene mai troncato.
2. Il taglio avviene **sempre su un confine di turno**: mai si lascia un messaggio utente senza la risposta dell'assistente.
3. I messaggi archiviati **non vengono buttati**: vanno in IndexedDB (tabella `messages`), così L2 può ricostruirli.
4. Il conteggio è in token, non in messaggi: un messaggio da 5 parole e uno da 200 parole non hanno lo stesso costo.

### Pseudocodice

```ts
function selectRecentWindow(messages: Message[], keepLast: number): Message[] {
  const system = messages.filter(m => m.role === 'system')
  const turns = messages.filter(m => m.role !== 'system')
  // 'turns' è una lista alternata user/assistant: prendiamo gli ultimi N
  // elementi e risaliamo fino a trovare l'inizio di un turno 'user'.
  let start = Math.max(0, turns.length - keepLast)
  while (start > 0 && turns[start].role !== 'user') start--
  return [...system, ...turns.slice(start)]
}
```

---

## 5. Livello L2 — Rolling Summary (P1)

Quando i messaggi archivati superano la soglia, si genera un riassunto e lo si inietta come messaggio `system` sintetico.

### Flusso

```ts
1. archivio = messaggi oltre la finestra recente
2. se archivio.count < trigger → esci
3. riassunto = await summarize(archivio)        // Worker separato, fuori dal percorso critico
4. salva riassunto in tabella 'summaries'
5. prompt = L0 + L1 + riassunto + finestra recente
```

### Prompt di riassunto (per modelli piccoli)

Il prompt del documento originale è giusto nella sostanza. Due aggiustamenti che contano sui 0.5B:

```ts
Riassumi la conversazione precedente in modo conciso.
Mantieni:
- Nome e preferenze dell'utente
- Fatti importanti detti
- Decisioni prese
- Stato emotivo / argomenti aperti
Scrivi in italiano, massimo 150-200 parole.
```

Versione consigliata (più esplicita sul formato, molto più tollerante ai 0.5B):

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

Tre regole che salvano il 0.5B:

- **«Scrivi SOLO il riassunto»** — previene il preambolo («Certo! Ecco il riassunto:») che inquinerebbe il contesto.
- **«Non inventare»** — riduce le allucinazioni dentro il riassunto.
- **Limite in parole, non in token** — i modelli piccoli contano male i token, le parole le contano bene.

### Drift

Il drift (riassunto che si degrada a ogni generazione) è il difetto strutturale del rolling summary. Tre contromisure:

1. **Rebuild periodico dalle fonti**: ogni `REBUILD_SUMMARY_EVERY` refresh, il riassunto viene rigenerato a partire dai *messaggi originali archiviati* (che conserviamo in IndexedDB), non dal riassunto precedente. Questo interrompe la catena di degradazione.
2. **Formato a slot**: il riassunto usa intestazioni fisse (`## Chi è`, `## Cosa stiamo facendo`, `## Aperto`), così ogni refresh sostituisce lo slot e non si accumula.
3. **Separazione dei fatti**: i fatti *duri* (nome, scadenze, preferenze) non stanno nel riassunto ma nel memory bank L1, che non viene mai ri-generato. Il riassunto fa solo narrazione.

---

## 6. Livello L1 — Memory Bank (P2)

Il riassunto è narrativo e volatile; il memory bank è **strutturato e persistente**. È il livello che permette al companion di ricordare davvero.

### Schema

```ts
type FactCategory =
  | 'identity'    // nome, come chiamare, età
  | 'preference'  // gusti, abitudini, come preferisce essere trattato
  | 'project'     // cosa sta facendo, scadenze
  | 'event'       // eventi passati, viaggi, esami
  | 'boundary'    // cosa NON fare (argomenti vietati, allergie, trigger)

interface MemoryFact {
  id: string
  category: FactCategory
  key: string            // 'name', 'favourite_music'
  value: string
  confidence: number     // 0..1
  source: 'rule' | 'llm' | 'user'
  createdAt: number
  lastSeenAt: number
  expiresAt?: number
  pinned: boolean        // i fatti pinnati non decadono mai
  status: 'active' | 'superseded' | 'archived'
}
```

### Estrazione ibrida (regola + LLM)

Con 0.5B un'estrazione **pura** da LLM in JSON è inaffidabile. La strategia robusta è ibrida.

**Fase A — regole deterministiche** (alta precisione, zero costo, zero allucinazione):

```ts
const EXTRACTION_RULES: RegExp[] = [
  /(?:mi chiamo|sono)s+([A-ZÀ-Ý][w'À-ÿ]{1,24})/i,          // → identity.name
  /(?:mi piace|adoro|mi piacciono)s+([^.,!?
]{2,60})/i,          // → preference
  /(?:lavoro|studio|allargo)s+(?:a|come)s+([^.,!?
]{2,60})/i,   // → project
  /(?:esame|consegna|scadenza)s+(?:ils+)?([^.,!?
]{2,40})/i,     // → event
]
```

**Fase B — LLM per il resto**, ma con **formato a linee**, non JSON:

```ts
FATTO | preferenza | musica | ascolta jazz la sera
FATTO | progetto | tesi | sta scrivendo una tesi in economia
FATTO | evento | esame | esame di statistica il 15 dicembre
```

Una riga per fatto, separatore `|`. Perché:

- il JSON (`{"a": 1}`) su 0.5B produce virgolette mancanti, chiavi inventate, array annidati sbagliati;
- il formato a linee ha **una sola chance di errore per riga** e una riga malformata si scarta, non invalida tutto;
- il parser è 15 righe di regex.

Parsing difensivo:

```ts
function parseFacts(text: string): Partial<MemoryFact>[] {
  return text.split('
')
    .map(l => l.trim())
    .filter(l => l.startsWith('FATTO'))
    .map(l => {
      const [_, category, key, ...rest] = l.split('|').map(s => s.trim())
      if (!category || !key || rest.length === 0) return null
      return { category: category as FactCategory, key, value: rest.join(' ').trim() }
    })
    .filter(Boolean) as Partial<MemoryFact>[]
}
```

### Controllo di qualità e consolidamento

```ts
function consolidate(incoming: Partial<MemoryFact>[], existing: MemoryFact[]): MemoryFact[] {
  const byKey = new Map(existing.map(f => [f.key, f]))
  for (const f of incoming) {
    if (!f.key || !f.value) continue
    const prev = byKey.get(f.key)
    if (!prev) {
      byKey.set(f.key, { ...f, id: crypto.randomUUID(), confidence: 0.6,
                         source: 'llm', createdAt: Date.now(), lastSeenAt: Date.now(),
                         pinned: false, status: 'active' })
    } else {
      byKey.set(f.key, { ...prev, ...f, id: prev.id, confidence: Math.min(1, prev.confidence + 0.15),
                         lastSeenAt: Date.now(), status: 'active' })
    }
  }
  return [...byKey.values()]
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.lastSeenAt - a.lastSeenAt)
    .slice(0, MEMORY_FACTS_MAX)
}
```

### Decadimento

```ts
function decay(facts: MemoryFact[], now: number): MemoryFact[] {
  return facts.map(f => {
    if (f.pinned || f.status !== 'active') return f
    const ageDays = (now - f.lastSeenAt) / 86_400_000
    if (ageDays > 90) return { ...f, status: 'archived' }
    return { ...f, confidence: Math.max(0.2, f.confidence - 0.01 * ageDays) }
  })
}
```

### UX (P2, differenziante)

- **Badge «ricorda 7 cose di te»** → apre un pannello con i fatti, editabili e cancellabili.
- Ogni fatto di origine LLM può essere **confermato** dall'utente (`source: 'user'`, `pinned: true`): la conferma è il segnale di qualità più forte che abbiamo.
- **Forget this**: cancellazione immediata di un fatto.
- Export/import JSON della memoria (portabilità + privacy).

### Privacy (vincolo di progetto)

La memoria è il dato più sensibile dell'app: contiene informazioni personali e affettive. Deve essere **esportabile e cancellabile** con un comando, e di default **non** deve finire in nessun backup cloud. Va scritto esplicitamente nel README: «tutto resta sul dispositivo, e puoi cancellare tutto con un tocco».

---

## 7. Conteggio token offline

Per il budgeting serve un conteggio token **del modello vero**, non un'approssimazione generica.

| Opzione | Accuratezza | Costo | Verdetto |
|---------|-------------|-------|----------|
| Tokenizer Qwen (`tokenizer.json`, 7 MB) | esatta | +7 MB (già scaricato col modello) + parse | ✅ **usare** |
| `gpt-tokenizer` / `js-tiktoken` | ~10-20% errore | ~1 MB | ❌ BPE diversa da Qwen, conteggio sbagliato |
| Euristica `chars / 3.6` | ~15% errore | zero | ✅ fallback, e per l'italiano 3.6 è più realistico di 4 |

`tokenizer.json` è già parte del download del modello: **non è un costo aggiuntivo**. Va però precaricato in modo lazy e messo in cache, perché il primo `encode()` costa ~200-400 ms.

```ts
export class TokenCounter {
  private tokenizer: any = null
  private ready = false

  async init(tokenizer: any) { this.tokenizer = tokenizer; this.ready = true }

  count(text: string): number {
    if (!this.ready || !this.tokenizer) return Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    try {
      const ids = this.tokenizer.encode(text)
      return ids?.dims?.at(-1) ?? Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    } catch {
      return Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    }
  }

  countMessages(messages: Message[]): number {
    // overhead: 4 token per messaggio (special tokens + role markers)
    return messages.reduce((n, m) => n + this.count(m.content) + 4, 0)
  }
}
```

Nel prompt di budgeting, l'overhead per messaggio va contato: `DEFAULT_MESSAGE_OVERHEAD = 4` (è il valore che usa anche `@lacspace/memory`).

---

## 8. Worker e isolate

Il riassunto è una generazione LLM: su mobile può durare 5-20 secondi. **Non deve mai stare sul percorso critico.**

```ts
main thread          │  worker (transformers.js)
─────────────────────┼──────────────────────────────────
render chat          │  pipeline text-generation
composizione prompt  │  ├─ generate(risposta utente)
                     │  ├─ generate(riassunto)   ← task di background
                     │  └─ update(riassunto) → notifica main
```

Vincoli:

- **un solo modello in memoria**: lo stesso worker serve la chat e i task di riassunto. Due pipeline = 2× memoria.
- **code di priorità**: se arriva un messaggio utente mentre il riassunto è in corso, il riassunto si sospende o si abortisce. La risposta all'utente ha sempre la precedenza.
- **nessuna concorrenza sulla pipeline**: le chiamate si serializzano in coda.
- la cache KV della chat e quella del riassunto sono **oggetti separati**: il riassunto non deve sporcare la cache della conversazione.

---

## 9. Riuso della KV cache e «epoche di prefisso»

Questo è il punto più delicato, e vale la pena leggerlo con attenzione.

### Cosa offre transformers.js v4

La v4 (Apache-2.0) espone `DynamicCache` e l'opzione `past_key_values`. **Attenzione**: in transformers.js v3 `DynamicCache` non esiste (verificato: 0 occorrenze in 3.7.6) — la v4 è il requisito minimo per questo progetto:

```ts
import { pipeline, DynamicCache } from '@huggingface/transformers'

const generator = await pipeline('text-generation', 'onnx-community/Qwen2.5-0.5B-Instruct', { dtype: 'q4f16', device: 'webgpu' })
const cache = new DynamicCache()

const messages = [{ role: 'user', content: 'Ciao' }]
const t1 = await generator(messages, { max_new_tokens: 128, past_key_values: cache })
messages.push(t1[0].generated_text.at(-1))
// turno 2: si rimanda TUTTA la conversazione, la cache salta il prefisso già codificato
const t2 = await generator(messages, { max_new_tokens: 128, past_key_values: cache })
```

Il guadagno è reale: al secondo turno il modello codifica **solo i token nuovi**.

### Il vincolo (non documentato in modo ovvio)

Nel codice, `decoder_prepare_inputs_for_generation` fa slicing di `input_ids` a partire da `past_length`:

```ts
else if (past_length < input_ids.dims[1]) {
    model_inputs.input_ids = input_ids.slice(null, [past_length, null]);
}
```

Non c'è **nessuna verifica** che i token in cache corrispondano a quelli del nuovo prompt. La cache è *posizionale*. Conseguenza diretta:

> Se cambi il system prompt, il memory bank o il riassunto, la cache invecchia ma viene comunque usata → il modello riceve una KV cache del prefisso vecchio con i token del prefisso nuovo → **output corrotto, in modo silenzioso**.

E con sliding window il problema è inverso: togliere i messaggi più vecchi cambia il prefisso.

### Progetto: epoche di prefisso

La soluzione è rendere esplicita l'**invalidazione della cache**:

```ts
class ContextAssembler {
  private cache = new DynamicCache()
  private cacheEpoch = 0
  private cachedPrefixHash: string | null = null

  /** Hash del prefisso stabile (L0 + L1 + L2). Se cambia, la cache non è più valida. */
  private stablePrefixHash(l0: string, l1: string, l2: string): string {
    return hash(`${l0}||${l1}||${l2}`)
  }

  async build(l0: string, l1: string, l2: string, recent: Message[]) {
    const h = this.stablePrefixHash(l0, l1, l2)
    if (h !== this.cachedPrefixHash) {
      await this.cache.dispose()          // ⚠ obbligatorio
      this.cache = new DynamicCache()
      this.cachedPrefixHash = h
      this.cacheEpoch++
    }
    const messages = buildChatMessages(l0, l1, l2, recent)
    return { messages, cache: this.cache, epoch: this.cacheEpoch }
  }

  async dispose() { await this.cache.dispose() }
}
```

Regole operative:

1. **La cache vale solo se il prefisso è bit-identico.** `hash(L0 + L1 + L2)` va ricalcolato a ogni turno; se cambia → `dispose()` + nuova cache.
2. **Il riassunto è dentro l'hash**: ogni refresh del riassunto invalida la cache. È il costo del rolling summary, e va accettato consapevolmente.
3. **Il memory bank è dentro l'hash**: la sua modifica (rarissima) invalida la cache. Va bene.
4. **La finestra recente NON è nell'hash**: cresce a ogni turno, ma la cache si estende naturalmente perché i token vecchi restano identici e i nuovi vengono codificati. È esattamente il caso d'uso previsto.
5. **Al cambio di personaggio** → dispose totale.
6. **Dispose esplicito** a fine sessione e su cambio pagina, per liberare i tensor GPU.

### Il compromesso

Ogni refresh del riassunto (ogni ~12 messaggi archiviati) fa perdere la cache → un prefill completo. Il bilancio:

- senza rolling summary: prefill completo a ogni turno, sempre;
- con rolling summary: prefill completo solo ogni ~12 messaggi, e nei turni intermedi si codifica solo la coda.

**Il rolling summary vince nettamente**, e per un motivo che nessuna delle librerie considerate menziona: comprime il *lavoro*, non solo i token.

### Nota: l'hash deve coprire il testo, non la struttura

I livelli sono separati da righe vuote e intestazioni esattamente perché l'hash sia stabile e il diff leggibile quando un livello cambia. Ogni volta che si tocca la serializzazione di L0/L1/L2, l'hash cambia e la cache si invalida: va bene, ma va saputo.

---

## 10. API del modulo

```ts
src/ai/context/
├── types.ts              # Message, MemoryFact, ContextBudget, Level
├── tokenCounter.ts       # TokenCounter (tokenizer + fallback euristico)
├── memoryBank.ts         # CRUD fatti, regole di estrazione, decadimento
├── rollingSummary.ts     # prompt di riassunto, trigger, rebuild dalle fonti
├── contextAssembler.ts   # assemblaggio L0..L3, budget, epoche di cache
├── llmBridge.ts          # adattatore transformers.js (invoke, summarize)
└── prompts.ts            # i testi dei prompt, versionati e testabili

src/ai/context/__tests__/
├── tokenCounter.test.ts
├── memoryBank.test.ts
├── rollingSummary.test.ts
└── contextAssembler.test.ts   # budget, confini di turno, invalidazione cache
```

### Contratto di `llmBridge`

```ts
export interface LlmBridge {
  generate(messages: Message[], opts?: { maxNewTokens?: number; stream?: boolean }): Promise<string>
  summarize(messages: Message[], prompt: string): Promise<string>   // task di background
  countTokens(text: string): number
}
```

L'implementazione `TransformersBridge` avvolge la pipeline. Il `summarize` usa **una cache separata** (o nessuna cache: un riassunto non beneficia del prefisso).

---

## 11. Checklist di accettazione

Funzionale:

- [x] Il prompt assemblato non supera mai `CONTEXT_BUDGET_TOKENS` (verificato con `TokenCounter` nei test automatici)
- [x] Il taglio della finestra recente cade **sempre** all'inizio di un turno utente (saltando anche eventuali saluti `assistant` orfani iniziali)
- [x] Il system prompt (L0) è presente in ogni richiesta, mai troncato
- [x] I messaggi archiviati restano in IndexedDB e sono recuperabili
- [x] Il riassunto non contiene preamboli («Ecco il riassunto:»)
- [x] Un fatto estratto due volte non crea duplicati
- [x] Modificare un fatto invalida la cache (test automatico)
- [x] Il refresh del riassunto invalida la cache (test automatico)
- [x] Il riepilogo del riassunto non supera `SUMMARY_MAX_TOKENS`
- [ ] Il companion ricorda il nome dell'utente dopo 30+ messaggi *(da validare su sessione lunga reale con Gemma 3 1B)*
- [ ] Il companion non si contraddice su un fatto già archiviato *(consolidamento testato; da validare in sessione lunga reale)*

Qualità:

- [ ] Coerenza del tono: il riassunto non spegne il tono affettivo *(da valutare qualitativamente su conversazioni lunghe)*
- [ ] Nessuna perdita di argomenti aperti *(da valutare qualitativamente su conversazioni lunghe)*
- [x] Il rebuild periodico (ogni 3 refresh) riporta i fatti persi col drift (testato con mock bridge su 3 generazioni)

Privacy:

- [x] «Cancella tutto» rimuove conversazioni, fatti e cache
- [x] La memoria è esportabile e reimportabile
- [x] Nessuna chiamata di rete per estrarre o riassumere

---

## 12. Strumenti verificati — sintesi

Dettaglio completo e fonti in `OFFLINE-AI-COMPANION-SPEC-v2.md` §14.

| Strumento | Versione | Licenza | Peso | Adatto? |
|-----------|----------|---------|------|---------|
| `slimcontext` | 2.1.3 | MIT | 37 KB, 0 deps | ispirazione sì, dipendenza no |
| `@lacspace/memory` | 1.0.0 | Lacspace Free 1.0 (**non OSI**) | 76 KB, 0 deps | il più vicino, ma licenza da valutare |
| `contextkit` | 0.1.0 | MIT | GitHub only (**non su npm**) | no |
| `@lokul/lokulmem` | 0.1.2 | MIT | **163 MB**, +web-llm | solo come riferimento di design |
| `mcp-memory-service` | 13.2.0 | Apache-2.0 | server Python | no (ma ottimo riferimento) |
| `langchain` `SummarizationMiddleware` | 1.2.7 | MIT | +langgraph, zod | no, troppo pesante |
| Chrome Summarizer API | Chrome 138+ | — | — | solo desktop, niente Android/iOS |

**Cosa copiamo da ciascuno** (design, non codice):

- da `slimcontext`: l'interfaccia `Compressor` con modello iniettato (`invoke`) — l'adattatore per transformers.js sono ~15 righe;
- da `@lacspace/memory`: il modello `createMemory({ keepLast, keepSystem, summarize, countTokens })` e il default `chars ÷ 4`;
- da `contextkit`: la gerarchia a 3 livelli (micro-compact gratuito → auto-compact con LLM → circuit breaker) e l'idea del **fallback a cascata**;
- da `@lokul/lokulmem`: il ciclo `augment()` / `learn()` / `manage()`, il decay/reinforce dei fatti, e la rilevazione delle **contraddizioni**;
- da `mcp-memory-service`: la separazione tra memoria di sessione e memoria consolidata, e la **consolidazione autonoma**;
- da Chrome: il principio dell'**ancoraggio** — il riassunto sta in `initialPrompts` e non viene mai evictato.

---

## 13. Roadmap

| Fase | Contenuto | Priorità | Stato |
|------|-----------|----------|-------|
| A | `TokenCounter` + `ContextAssembler` con sliding window, budget in token | **P0** | ✅ Completata |
| B | `DynamicCache` + epoche di prefisso, dispose su cambio | **P0** | ✅ Completata |
| C | `RollingSummary` in worker, trigger, rebuild anti-drift | **P1** | ✅ Completata |
| D | `MemoryBank` con regole + LLM, schema, decadimento | **P2** | ✅ Completata |
| E | Pannello memoria editabile, conferma utente, export/cancel | **P2** | ✅ Completata |
| F | Contraddizioni: rilevazione e risoluzione automatica | **P3** | ✅ Implementata in `consolidate()` |
