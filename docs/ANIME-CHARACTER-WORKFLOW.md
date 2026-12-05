# Workflow: Generare Personaggi Anime Giapponesi 2.5D (.iki) da Immagine Singola

## Scelta dello strumento e architettura 2.5D
Tra i progetti valutati (`Keshin2D-Unlimited`, `mesh-avatar-studio`, `ai-chan-sheets`, `livliv-dev/player`):
- Usiamo il workflow **single-image → layered 2.5D rig** (stile `mesh-avatar-studio` / `livliv-dev/player`), compilato nativamente per il motore WebGL2 **`@ikijs/engine`** già presente nell'app:
  - **Deformer gerarchici 2.5D**: `def_body` (respiro e oscillazione busto) → `def_head` (perno reale sul collo) → `def_head_warp` (**griglia anatomica `warp2d` 4×6 su `ParamAngleX × ParamAngleY`** ancorata a 0 px sul collo per prospettiva 2.5D reale senza disallineamenti).
  - **Occhi anime vivi con stencil clipping**: estrazione delle **iridi originali disegnate** ritagliate con maschera WebGL2 dentro la sclera (`clip.masks`), così lo sguardo segue il dito/cursore e si guarda intorno naturalmente.
  - **Sopracciglia estratte + palpebre blink/wink + occhi felici `⌒⌒`**: `eyelid_closed` per blink/sleepy e `eyelid_smile` per risata/occhiolino, senza aloni sui capelli.
  - **3 bocche allineate al pixel esatto delle labbra**: sorriso originale estratto (`mouth_neutral`), bocca aperta D-shape per lip-sync/sorriso/risata (`mouth_open`), bocca imbronciata/triste (`mouth_sad`).
  - **Doppia fisica a molla su mesh**: `hair_sway` (`ParamHairFront`) per frangia/fiocchi e `braid_sway` (`ParamBraidSway`) per la treccia laterale.
  - **16 emozioni canoniche + 12 animazioni one-shot (`motions`)**: `Nod`, `Happy`, `Laugh`, `Shy`, `Surprised`, `Sad`, `Angry`, `Smitten`, `Thinking`, `Wink`, `Sleepy`, `Puffed`.

---

## 1. Prompt per generare un nuovo ritratto anime (immagine singola)

```text
High-resolution Japanese anime cel-shaded upper-body portrait (3:4 or 4:5 vertical),
symmetrical front-facing bust-up pose (waist-up, centered horizontally, full head and shoulders inside frame with margin at top).
[DESCRIVI QUI IL PERSONAGGIO: capelli, occhi, espressione gentile con bocca chiusa e sorriso accennato, abito/uniforme].
Clean crisp dark anime lineart, delicate cel-shading, expressive anime eyes with soft highlights, subtle pink cheek blush.
CRITICAL: Pure solid flat #FFFFFF white background, completely empty, NO furniture, NO table, NO shadows on background, NO text, NO watermark.
```

---

## 2. Pipeline Python: da immagine singola a file `.iki` 2.5D

Lo script [generate_iki_character.py](../scripts/generate_iki_character.py) usa **Python 3 + Pillow + NumPy** per:
1. Scontornare con flood-fill dai bordi (preservando i bianchi interni di vestiti e occhi).
2. Rilevare automaticamente i landmark facciali (`cx`, `eye_y`, `eye_dx`, `brow_y`, `mouth_y`, `chin_y`, `neck_y`) ancorando mento e bocca alla geometria reale degli occhi (evitando di posizionare la bocca sul naso).
3. Estrarre iridi, ciglia, sopracciglia e sorriso originale pulendo con inpainting la base viso.
4. Esportare un file `.iki` standalone con texture **WebP con canale alfa** (`data:image/webp;base64,...`, ~5× più leggero del PNG, accettato nativamente da `@ikijs/format` e `@ikijs/engine`) + il ritratto statico `portrait_rgba.webp` usato durante il boot WebGPU e come fallback selfie, più una strip visiva di verifica opzionale (`--preview-out`).

```bash
python scripts/generate_iki_character.py \
  --input assets/characters/luna/source.png \
  --name "Luna" \
  --out-dir public/characters/luna \
  --iki-out public/characters/luna/luna.iki \
  --preview-out scratch/luna_preview.png
```

### Parametri opzionali
- `--texture-format webp|png`: formato texture embedded nel `.iki` (default `webp`, lossless per ciglia/sopracciglia/bocca e q92 per busto/testa).
- `--save-debug-layers`: salva anche tutti i layer PNG intermedi in `--out-dir` per ispezione/debug (disattivato di default per mantenere `public/` e `dist/` puliti e leggeri).
- `--eye-y <px>`, `--eye-dx <px>`: altezza e semi-distanza orizzontale degli occhi (su tela `768×960`).
- `--brow-y <px>`: altezza delle sopracciglia.
- `--mouth-y <px>`: altezza esatta delle labbra.
- `--neck-y <px>`: altezza del perno collo tra testa e busto.

---

## 3. Integrazione nell'app (per AI o sviluppatori)

### Opzione A — Import rapido senza toccare codice
1. Genera il file `.iki` con `scripts/generate_iki_character.py`.
2. Nell'app apri **Personaggio** (tap sul nome in alto a sinistra) → **Carica file `.iki`** e seleziona il file generato.
3. Il personaggio viene salvato in `IndexedDB` (`db.characters`) ed è subito selezionabile.

### Opzione B — Aggiungere un personaggio built-in (100% automatico, zero codice TypeScript!)
L'app scansiona **automaticamente** a build-time tutte le sottocartelle di `public/characters/<slug>/` tramite il plugin Vite `virtual:character-roster` in `vite.config.ts` e carica il `.iki` in lazy-loading solo quando il personaggio viene scelto.

1. Salva l'immagine sorgente originale (fuori da `public/` per non appesantire `dist/`) in:
   - `assets/characters/<slug>/source.png`
2. Esegui lo script con `--write-manifest` per generare **tutti e 3 i file** (`<slug>.iki`, `portrait_rgba.webp`, `character.json`) dentro `public/characters/<slug>/`:
   ```bash
   python scripts/generate_iki_character.py \
     --input assets/characters/<slug>/source.png \
     --name "NomePersonaggio" \
     --out-dir public/characters/<slug> \
     --iki-out public/characters/<slug>/<slug>.iki \
     --write-manifest \
     --voice chiara \
     --tagline-it "Breve descrizione in italiano" \
     --tagline-en "Short English tagline" \
     --preview-out scratch/<slug>_preview.png
   ```
3. Personalizza (opzionale) il campo `systemPrompt` dentro `public/characters/<slug>/character.json` (in italiano naturale, mantenendo le istruzioni finali per `[selfie]` e `[emotion]`).
4. **Fine!** Non devi modificare nessun file TypeScript: al prossimo `npm run build` / `npm run dev`, il personaggio comparirà automaticamente nella griglia anteprima del pannello **Personaggio**, con la sua voce, personalità, ritratto statico di boot, selfie e cache offline PWA.

---

## 4. Checklist di verifica obbligatoria (per AI)
1. **Ispezione visiva**: apri l'immagine generata da `--preview-out` e verifica che:
   - lo sfondo sia trasparente pulito senza aloni bianchi;
   - occhi, sopracciglia e bocca cadano esattamente sui tratti del viso;
   - il collo sia allineato al busto nelle pose inclinate (`warp2d` ancorato a 0 px sul collo).
2. **Verifica build e test** (su Windows PowerShell 5.1 usa `;` e `$LASTEXITCODE`, mai `&&`):
   ```powershell
   npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   npm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   npm run build
   ```
3. Verifica che `public/characters/<slug>/` contenga solo `<slug>.iki` e `portrait_rgba.webp` (nessun `source.png` né layer di debug).
