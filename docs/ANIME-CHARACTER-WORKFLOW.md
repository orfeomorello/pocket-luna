# Workflow: Generating 2.5D Japanese Anime Characters (`.iki`) from a Single Image

## Tooling & 2.5D Architecture
Among the evaluated approaches (`Keshin2D-Unlimited`, `mesh-avatar-studio`, `ai-chan-sheets`, `livliv-dev/player`), Pocket Luna uses a **single-image → layered 2.5D rig** workflow compiled natively for the built-in WebGL2 **`@ikijs/engine`**:
- **Hierarchical 2.5D deformers**: `def_body` (breathing & torso sway) → `def_head` (real neck pivot) → `def_head_warp` (**anatomical `warp2d` 4×6 grid on `ParamAngleX × ParamAngleY`** anchored at `0 px` on the neck for true 2.5D perspective without detachment).
- **Live anime eyes with stencil clipping**: extracts the **original painted irises** clipped inside the sclera via WebGL2 masks (`clip.masks`), so the gaze smoothly follows the cursor/touch and looks around naturally.
- **Extracted eyebrows + blink/wink eyelids + happy `⌒⌒` eyes**: `eyelid_closed` for blink/sleepy and `eyelid_smile` for laugh/wink, without hair halos.
- **3 pixel-aligned mouths**: extracted original smile (`mouth_neutral`), D-shape open mouth for lip-sync/smile/laugh (`mouth_open`), and pout/sad mouth (`mouth_sad`).
- **Dual spring physics on meshes**: `hair_sway` (`ParamHairFront`) for bangs/ribbons and `braid_sway` (`ParamBraidSway`) for side braids.
- **16 canonical emotions + 12 one-shot animations (`motions`)**: `Nod`, `Happy`, `Laugh`, `Shy`, `Surprised`, `Sad`, `Angry`, `Smitten`, `Thinking`, `Wink`, `Sleepy`, `Puffed`.

---

## 1. Prompt to Generate a New Anime Portrait (Single Image)

```text
High-resolution Japanese anime cel-shaded upper-body portrait (3:4 or 4:5 vertical),
symmetrical front-facing bust-up pose (waist-up, centered horizontally, full head and shoulders inside frame with margin at top).
[DESCRIBE THE CHARACTER HERE: hair, eyes, gentle expression with closed mouth and subtle smile, outfit/uniform].
Clean crisp dark anime lineart, delicate cel-shading, expressive anime eyes with soft highlights, subtle pink cheek blush.
CRITICAL: Pure solid flat #FFFFFF white background, completely empty, NO furniture, NO table, NO shadows on background, NO text, NO watermark.
```

---

## 2. Python Pipeline: Single Image to 2.5D `.iki` File

Install the Python dependencies once (Python 3.9+):

```bash
python -m pip install -r scripts/requirements.txt
```

The script [generate_iki_character.py](../scripts/generate_iki_character.py) uses **Python 3 + Pillow + NumPy** to:
1. Remove the background via border flood-fill (preserving interior whites on clothes and eyes).
2. Auto-detect facial landmarks (`cx`, `eye_y`, `eye_dx`, `brow_y`, `mouth_y`, `chin_y`, `neck_y`) anchoring chin and mouth to real eye geometry.
3. Extract irises, eyelashes, eyebrows, and the original smile while inpainting the clean face base.
4. Export a standalone `.iki` file with **WebP alpha textures** (`data:image/webp;base64,...`, ~5× smaller than PNG, natively supported by `@ikijs/format` and `@ikijs/engine`), plus `portrait_rgba.webp` (used during WebGPU boot and as selfie fallback) and an optional visual QA strip (`--preview-out`).

```bash
python scripts/generate_iki_character.py \
  --input assets/characters/luna/source.png \
  --name "Luna" \
  --out-dir public/characters/luna \
  --iki-out public/characters/luna/luna.iki \
  --preview-out scratch/luna_preview.png
```

### Optional Parameters
- `--texture-format webp|png`: embedded texture format in `.iki` (default `webp`, lossless for lashes/brows/mouth and q92 for torso/head).
- `--tagline-ja <text>`: Japanese tagline for the preview card (otherwise a generic one is written).
- `--character-id <id>`: overrides the default `<slug>-default` id. The `--out-dir` folder name MUST already be a lowercase slug (`[a-z0-9][a-z0-9_-]*`), because Vite derives the public URL from the folder name. The script fails fast with an actionable error otherwise.
- `--save-debug-layers`: also saves intermediate PNG layers in `--out-dir` for inspection/debugging (disabled by default to keep `public/` and `dist/` lean).
- `--eye-y <px>`, `--eye-dx <px>`: eye vertical position and half-spacing (on a `768×960` canvas).
- `--brow-y <px>`: eyebrow height.
- `--mouth-y <px>`: exact lip height.
- `--neck-y <px>`: neck pivot height between head and torso.

---

## 3. Integrating into the App (for AI Agents or Developers)

### ⚠️ In-app "Auto-Rig" is a lightweight preview, not this rig

**Create character from image (Auto-Rig)** inside the app builds a deliberately minimal model: one static image layer, 3 expressions, no iris/gaze layer, no eyelids, no hair physics. It is fine for a quick preview but it is NOT the 2.5D rig described in this document. For a real companion with 16 emotions, live gaze and physics, always use the Python pipeline below.

### Option A — Quick Import (No Code Changes)
1. Generate the `.iki` file with `scripts/generate_iki_character.py`.
2. In the app, open **Character** (tap the name in the top-left) → **Load `.iki` file** and select the generated file.
3. The character is saved in `IndexedDB` (`db.characters`) and ready to use immediately.

### Option B — Add a Built-in Character (100% Automatic, Zero TypeScript Changes!)
The app **automatically scans** all `public/characters/<slug>/` subfolders at build time via the `virtual:character-roster` Vite plugin in `vite.config.ts`, and lazy-loads each `.iki` file only when selected.

1. Save the original source image (outside `public/` so it does not bloat `dist/`) at:
   - `assets/characters/<slug>/source.png`
2. Run the script with `--write-manifest` to generate **all 3 files** (`<slug>.iki`, `portrait_rgba.webp`, `character.json`) inside `public/characters/<slug>/`:
   ```bash
   python scripts/generate_iki_character.py \
     --input assets/characters/<slug>/source.png \
     --name "CharacterName" \
     --out-dir public/characters/<slug> \
     --iki-out public/characters/<slug>/<slug>.iki \
     --write-manifest \
     --voice chiara \
     --tagline-it "Breve descrizione in italiano" \
     --tagline-en "Short English tagline" \
     --tagline-ja "短い日本語の説明" \
     --preview-out scratch/<slug>_preview.png
   ```
3. Optionally customize `systemPrompt` inside `public/characters/<slug>/character.json` (keeping the final `[selfie]` and `[emotion]` tag instructions). The script warns on stderr if `character.json` already exists, because regenerating overwrites any manual edits to the manifest.
4. **Done!** No TypeScript files need editing: on the next `npm run dev` / `npm run build`, the character automatically appears in the **Character** preview grid with its voice, personality, boot portrait, selfie support, and offline PWA caching.

---

## 4. Mandatory Verification Checklist (for AI Agents)
1. **Visual inspection**: open the `--preview-out` image and verify:
   - clean transparent background with no white halos;
   - eyes, eyebrows, and mouth align accurately with facial features;
   - neck stays aligned with the torso on tilted poses (`warp2d` anchored at `0 px` on the neck).
2. **Build & test verification**:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
   *(On Windows PowerShell 5.1, chain with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` instead of `&&`.)*
   `npm test` now includes `src/character/__tests__/characterAssets.test.ts`, which verifies that every `public/characters/*/character.json` references real assets, has a valid slug-like id, and that its `.iki` parses with `@ikijs/format`.
3. Watch the dev server / build console: `[character-roster]` warnings mean a folder was skipped (missing `character.json`, malformed JSON, missing model file or duplicate id). Fix those before considering the character done.
3. Confirm `public/characters/<slug>/` contains only `<slug>.iki`, `portrait_rgba.webp`, and `character.json` (no `source.png` or debug layers).
