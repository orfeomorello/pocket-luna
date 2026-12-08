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
1. Remove the background via border flood-fill (preserving interior whites on clothes and eyes, preserving any pre-cleared source alpha, defringing 1 px bright border halos, and optionally clearing enclosed hair-shoulder pockets via `--clear-hair-pockets`).
2. Auto-detect facial landmarks (`cx`, `eye_y`, `eye_dx`, `brow_y`, `mouth_y`, `chin_y`, `neck_y`) using **sclera-anchored iris localization** and cheek-width scaling so both standard and larger-head anime portraits land accurately on eyes, mouth, chin, and neck.
3. Extract irises, eyelashes, eyebrows, and the original smile while inpainting the clean face base — auto-scaling eye/mouth patch dimensions for larger heads (`eye_dx > 58`) and filtering eyelid skin samples strictly to warm skin pixels (preventing bluish sclera/iris bleed on closed eyelids).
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
- `--neck-y <px>`: neck pivot height between head and torso (should sit cleanly below the chin line and above the collar).
- `--eye-w <px>`, `--eye-h <px>`: eye patch dimensions (default `0` = auto-scales proportionally from `eye_dx`; `76×44` for standard heads, larger for big-eyed anime portraits).
- `--mouth-w <px>`, `--mouth-h <px>`: mouth patch dimensions (default `0` = auto-scales from `eye_dx`; wider values fully erase wide smile corners and lower-lip shadows on `head_base`).
- `--clear-hair-pockets`: also clears enclosed background pockets trapped between long side hair and shoulders/arms (safe for dark outfits; check carefully if the character wears a white shirt).
- `--rig-version <str>`: sets `generator.rigger` in `.iki` and `rigVersion` in `character.json` (default `python-25d-anime-v5`). **Always bump this when regenerating an already-published built-in character** so `IndexedDB` (`db.characters`) automatically invalidates and re-fetches the updated `.iki`.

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

## 4. AI-Assisted Automatic Workflow (Give Only the Image)

You can also ask an AI coding assistant (such as Antigravity) to handle the entire character creation end-to-end starting from a single image file.

### What the user provides
Just give the assistant the **image file path or filename** (e.g., `C:\path\to\my_character.png`). Everything else (name, apparent age/vibe, personality, voice, taglines, `systemPrompt`) can be inferred automatically by inspecting the image, unless you want to override any of them.

### What the AI assistant does automatically
1. **Inspect the source image** to infer the character's visual traits, apparent age/vibe, outfit, expression, and aesthetic, and derive a fitting **name** (if not provided), **personality**, **`voice`**, **`systemPrompt`**, and **IT/EN/JA taglines**.
2. **Pick a lowercase slug** (`[a-z0-9][a-z0-9_-]*`) and copy/stage the source image to `assets/characters/<slug>/source.png` (outside `public/` so it does not bloat `dist/`).
3. **Run the 2.5D Python pipeline** with `--write-manifest`:
   ```bash
   python scripts/generate_iki_character.py \
     --input assets/characters/<slug>/source.png \
     --name "<Name>" \
     --out-dir public/characters/<slug> \
     --iki-out public/characters/<slug>/<slug>.iki \
     --write-manifest \
     --voice <voice> \
     --tagline-it "<Italian tagline>" \
     --tagline-en "<English tagline>" \
     --tagline-ja "<Japanese tagline>" \
     --preview-out scratch/<slug>_preview.png
   ```
4. **Visually inspect `scratch/<slug>_preview.png` AND dark-background/layer checks**:
   - Composite `portrait_rgba.webp` onto a **dark or magenta background** (not white!) to catch enclosed white background pockets trapped between long hair and shoulders or 1 px white halos; re-run with `--clear-hair-pockets` (or clear remaining pockets in `source.png`) if any appear.
   - Inspect `scratch/<slug>_preview.png` (and `head_base`/`body` layers via `--save-debug-layers` or texture extraction): verify closed/wink/laugh eyelids are pure skin tone with no peeking iris sliver, open/pout mouths show zero ghost smile corners or lower-lip dots, and `body` does not contain any part of the chin or lip. If needed, fine-tune `--eye-y`, `--eye-dx`, `--brow-y`, `--mouth-y`, `--neck-y`, `--eye-w`/`--eye-h`, or `--mouth-w`/`--mouth-h`.
5. **Customize `public/characters/<slug>/character.json`**: refine `systemPrompt` to match the requested personality (preserving the `[selfie]` and `[emotion]` tag instructions).
6. **Cache invalidation when updating an existing built-in character**: if `<slug>` was already loaded in the app before, bump `--rig-version` (e.g. `python-25d-anime-v6`) so `App.tsx` automatically replaces the stale `.iki` stored in `IndexedDB`, AND bump `CACHE_NAME` in `public/sw.js` so the PWA Service Worker purges cached `/characters/<slug>/*` files.
7. **Run the full verification checklist** (`npm run typecheck`, `npm test`, `npm run build`) and confirm no `[character-roster]` warnings appear.

---

## 5. Mandatory Verification Checklist (for AI Agents)
1. **Visual inspection (dark background + expressions + sliced layers)**:
   - Check `portrait_rgba.webp` over a **dark/magenta backdrop** — confirm zero enclosed white pockets between hair and shoulders and zero white edge halos;
   - Open `--preview-out` — confirm eyes, eyebrows, closed/winking eyelids (no blue tint, no peeking lower iris), and open/sad mouths (no leftover smile corners or lower-lip shadow) align accurately;
   - Confirm `neck_y` sits strictly **below the chin tip** so no chin/lip pixels bleed into `body` and the neck stays aligned with the torso on tilted poses (`warp2d` anchored at `0 px` on the neck).
2. **Cache invalidation (if updating an existing character)**:
   - Confirm `character.json` (`rigVersion`) and `<slug>.iki` (`generator.rigger`) carry a bumped version string and `public/sw.js` (`CACHE_NAME`) was bumped so `IndexedDB` and the Service Worker serve the updated model after `npm run build`.
3. **Build & test verification**:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
   *(On Windows PowerShell 5.1, chain with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` instead of `&&`.)*
   `npm test` now includes `src/character/__tests__/characterAssets.test.ts`, which verifies that every `public/characters/*/character.json` references real assets, has a valid slug-like id, and that its `.iki` parses with `@ikijs/format`.
4. Watch the dev server / build console: `[character-roster]` warnings mean a folder was skipped (missing `character.json`, malformed JSON, missing model file or duplicate id). Fix those before considering the character done.
5. Confirm `public/characters/<slug>/` contains only `<slug>.iki`, `portrait_rgba.webp`, and `character.json` (no `source.png` or debug layers).
