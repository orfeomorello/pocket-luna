#!/usr/bin/env python3
"""
Single-image Japanese Anime Character -> 2.5D @ikijs/engine (.iki) Pipeline (v2).

Inspired by mesh-avatar-studio and livliv-dev/player, adapted natively for
@ikijs/format v1 + @ikijs/engine WebGL2:
  - Border flood-fill background removal (preserves white clothing & sclera)
  - Vision-based anime facial landmark detection (eyes, brows, nose, mouth, neck)
    with optional exact CLI overrides
  - Artist-preserved extraction & clean skin inpainting:
      * Real extracted anime irises stencil-clipped inside sclera (live eye gaze!)
      * Real extracted anime eyebrows (tilt/raise per emotion)
      * Eyelash frame overlay + smooth skin-matched blink/wink + happy ^^ smile eyes
      * 3 mouth layers at exact lip coords: original smile, open lip-sync, sad/pout
  - Full 2.5D rig:
      * Matrix hierarchy (def_body -> def_head at neck pivot)
      * 2D Grid Warp Deformer (warp2d on ParamAngleX x ParamAngleY)
      * Seamless mesh-warped physics for hair/ribbons (ParamHairFront) and
        side braid/lower hair (ParamBraidSway)
      * 16 canonical expressions + 12 smooth one-shot animated motion clips

Usage:
  python scripts/generate_iki_character.py \
    --input assets/characters/luna/source.png \
    --name Luna \
    --out-dir public/characters/luna \
    --iki-out public/characters/luna/luna.iki \
    --preview-out scratch/preview.png
"""

from __future__ import annotations

import argparse
import base64
from collections import deque
import io
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


CANVAS_W = 768
CANVAS_H = 960


# ---------------------------------------------------------------------------
# Background removal & canvas normalization
# ---------------------------------------------------------------------------

def remove_background_floodfill(
    img: Image.Image,
    tolerance: float = 34.0,
    feather_radius: float = 1.2,
    clear_hair_pockets: bool = False,
) -> Image.Image:
    """Remove exterior background connected to image borders, preserving interior whites."""
    rgba = np.array(img.convert("RGBA"), dtype=np.uint8)
    rgb = rgba[:, :, :3].astype(np.float32)
    h, w = rgb.shape[:2]

    corners = np.array(
        [rgb[0, 0], rgb[0, w - 1], rgb[h - 1, 0], rgb[h - 1, w - 1]],
        dtype=np.float32,
    )
    bg_color = np.median(corners, axis=0)
    dist = np.linalg.norm(rgb - bg_color, axis=2)
    is_bg_candidate = dist <= tolerance

    visited = np.zeros((h, w), dtype=bool)
    bg_mask = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        if is_bg_candidate[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_bg_candidate[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_bg_candidate[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_bg_candidate[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    if clear_hair_pockets:
        # Also seed enclosed pure-background pockets trapped between long hair and shoulders/arms,
        # staying strictly outside the face/eyes and central clothing zone.
        for y in range(int(h * 0.45), int(h * 0.80)):
            for x in list(range(int(w * 0.14), int(w * 0.30))) + list(range(int(w * 0.70), int(w * 0.86))):
                if is_bg_candidate[y, x] and not visited[y, x]:
                    visited[y, x] = True
                    q.append((y, x))

    while q:
        cy, cx = q.popleft()
        bg_mask[cy, cx] = True
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_candidate[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    # Merge any pre-existing transparency (e.g. cleared enclosed hair pockets) into bg_mask
    # before defringing and feathering so inner edges have zero white halo on dark scenes.
    bg_mask |= rgba[:, :, 3] < 20
    dilated_bg = (
        np.array(
            Image.fromarray((bg_mask.astype(np.uint8) * 255), mode="L").filter(ImageFilter.MaxFilter(3)),
            dtype=np.uint8,
        )
        > 0
    )
    bg_mask |= dilated_bg & (dist < tolerance * 1.8)

    alpha = np.where(bg_mask, 0, 255).astype(np.uint8)
    alpha_img = Image.fromarray(alpha, mode="L")
    if feather_radius > 0:
        alpha_img = alpha_img.filter(ImageFilter.GaussianBlur(radius=feather_radius))
        alpha_arr = np.array(alpha_img, dtype=np.float32)
        alpha_arr = np.where(bg_mask, np.minimum(alpha_arr, 130.0), alpha_arr)
        alpha_arr = np.clip((alpha_arr - 20.0) * (255.0 / 235.0), 0, 255).astype(np.uint8)
    else:
        alpha_arr = alpha
    alpha_arr = np.minimum(alpha_arr, rgba[:, :, 3])

    rgba[:, :, 3] = alpha_arr
    return Image.fromarray(rgba, mode="RGBA")


def fit_to_canvas(rgba_img: Image.Image, target_w: int = CANVAS_W, target_h: int = CANVAS_H) -> Image.Image:
    """Trim transparent margins and fit portrait cleanly onto target_w x target_h."""
    alpha = np.array(rgba_img.getchannel("A"))
    ys, xs = np.where(alpha > 16)
    if len(xs) == 0 or len(ys) == 0:
        return rgba_img.resize((target_w, target_h), Image.Resampling.LANCZOS)

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = rgba_img.crop((x0, y0, x1, y1))

    cw, ch = cropped.size
    max_w = int(target_w * 0.90)
    max_h = int(target_h * 0.92)
    scale = min(max_w / cw, max_h / ch)
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    paste_x = (target_w - nw) // 2
    paste_y = target_h - nh
    canvas.paste(resized, (paste_x, paste_y), resized)
    return canvas


# ---------------------------------------------------------------------------
# Automatic anime facial landmark detection
# ---------------------------------------------------------------------------

def detect_face_landmarks(canvas: Image.Image) -> dict[str, int]:
    """
    Detect face center, eyes, brows, mouth, chin, and neck using skin-tone
    segmentation, sclera-anchored iris localization, and anime facial geometry.
    """
    arr = np.array(canvas, dtype=np.float32)
    r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
    lum = (r + g + b) / 3.0
    sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)

    ys, xs = np.where(a > 20)
    top_y = int(ys.min()) if len(ys) else 75
    bot_y = int(ys.max()) if len(ys) else CANVAS_H - 1
    char_h = max(300, bot_y - top_y)
    cx = CANVAS_W // 2

    # Warm anime skin mask in upper half of portrait
    is_skin = (a > 200) & (r > 195) & (g > 165) & (b > 140) & ((r - b) > 10)
    upper_skin = is_skin[top_y : top_y + int(char_h * 0.52), :]
    skin_ys, skin_xs = np.where(upper_skin)
    if len(skin_xs) > 200:
        cx = int(round(np.median(skin_xs)))
        face_top = top_y + int(np.percentile(skin_ys, 5))
        face_bot = top_y + int(np.percentile(skin_ys, 97))
    else:
        face_top = top_y + int(char_h * 0.19)
        face_bot = top_y + int(char_h * 0.40)

    face_h = max(100, face_bot - face_top)
    cheek_band = is_skin[face_top + int(face_h * 0.35) : face_top + int(face_h * 0.68), :]
    _, cxs = np.where(cheek_band)
    face_w = int(np.percentile(cxs, 98) - np.percentile(cxs, 2)) if len(cxs) > 100 else 200
    x_in = max(24, int(round(face_w * 0.14)))
    x_out = min(115, max(76, int(round(face_w * 0.44))))

    # 1. Detect eyes: prefer sclera-anchored iris detection (works across small & large anime eyes),
    #    falling back to symmetrical dark-band search when sclera is heavily tinted/shaded.
    is_sclera = (a > 200) & (r > 215) & (g > 215) & (b > 215) & (sat < 22)
    eye_search_a = face_top + int(face_h * 0.18)
    eye_search_b = face_top + int(face_h * 0.62)

    def find_eye_from_sclera(x_start: int, x_end: int) -> tuple[float, float] | None:
        scl = is_sclera[eye_search_a:eye_search_b, x_start:x_end]
        sy, sx = np.where(scl)
        if len(sx) <= 30:
            return None
        ey_est = eye_search_a + float(np.median(sy))
        ya = max(0, int(round(ey_est - 24)))
        yb = min(CANVAS_H, int(round(ey_est + 24)))
        xa = max(x_start, int(round(x_start + np.percentile(sx, 5) - 4)))
        xb = min(x_end, int(round(x_start + np.percentile(sx, 95) + 4)))
        roi_lum = lum[ya:yb, xa:xb]
        roi_r = r[ya:yb, xa:xb]
        roi_b = b[ya:yb, xa:xb]
        roi_sat = sat[ya:yb, xa:xb]
        is_warm = (roi_r > 195) & ((roi_r - roi_b) > 10)
        weights = np.where(is_warm, 0.0, np.clip(185.0 - roi_lum, 0.0, 185.0) + roi_sat * 0.5)
        weights[:5, :] *= 0.2
        total = float(weights.sum())
        if total < 20.0:
            return None
        yy, xx = np.mgrid[0 : roi_lum.shape[0], 0 : roi_lum.shape[1]]
        return (xa + float((xx * weights).sum() / total), ya + float((yy * weights).sum() / total))

    r_eye = find_eye_from_sclera(cx - x_out, cx - x_in)
    l_eye = find_eye_from_sclera(cx + x_in, cx + x_out)

    if r_eye is not None and l_eye is not None:
        r_icx, r_icy = r_eye
        l_icx, l_icy = l_eye
    else:
        best_eye_score = -1.0
        eye_y = int(round(face_top + face_h * 0.42))
        for y in range(eye_search_a, eye_search_b):
            left_band = 255.0 - lum[y - 6 : y + 7, cx - x_out : cx - x_in]
            right_band = 255.0 - lum[y - 6 : y + 7, cx + x_in : cx + x_out]
            center_bright = float(lum[y - 3 : y + 4, cx - 14 : cx + 14].mean())
            if center_bright < 185.0:
                continue
            score = float(left_band.mean() + right_band.mean())
            if score > best_eye_score:
                best_eye_score = score
                eye_y = y

        def find_iris_center(x_start: int, x_end: int) -> tuple[float, float]:
            roi = lum[eye_y - 16 : eye_y + 22, x_start:x_end]
            dark_w = np.clip(145.0 - roi, 0.0, 145.0)
            dark_w[:4, :] *= 0.2
            total = float(dark_w.sum())
            if total < 10.0:
                return ((x_start + x_end) / 2.0, float(eye_y))
            yy, xx = np.mgrid[0 : roi.shape[0], 0 : roi.shape[1]]
            icx = x_start + float((xx * dark_w).sum() / total)
            icy = (eye_y - 16) + float((yy * dark_w).sum() / total)
            return (icx, icy)

        r_icx, r_icy = find_iris_center(cx - x_out, cx - x_in)
        l_icx, l_icy = find_iris_center(cx + x_in, cx + x_out)

    cx = int(round((r_icx + l_icx) / 2.0))
    eye_dx = max(44, min(86, int(round((l_icx - r_icx) / 2.0))))
    eye_y = int(round((r_icy + l_icy) / 2.0))

    # 2. Detect chin strictly using eye_dx anime face geometry (1.90..2.55 * eye_dx below eye_y)
    chin_a = min(CANVAS_H - 20, eye_y + int(round(eye_dx * 1.90)))
    chin_b = min(CANVAS_H - 12, eye_y + int(round(eye_dx * 2.55)))
    chin_band = lum[chin_a:chin_b, cx - 8 : cx + 8].min(axis=1)
    chin_y = chin_a + int(np.argmin(chin_band)) if len(chin_band) > 0 else eye_y + int(round(eye_dx * 2.20))
    neck_y = min(CANVAS_H - 10, chin_y + 10)

    # 3. Detect mouth strictly below the nose and above the chin (55%..72% of eye_y -> chin_y)
    mouth_search_a = eye_y + int((chin_y - eye_y) * 0.55)
    mouth_search_b = eye_y + int((chin_y - eye_y) * 0.72)
    best_mouth_y = eye_y + int((chin_y - eye_y) * 0.63)
    best_mouth_dark = 0.0
    for y in range(mouth_search_a, max(mouth_search_a + 1, mouth_search_b)):
        row_dark = float((255.0 - lum[y - 1 : y + 2, cx - 18 : cx + 18]).mean())
        if row_dark > best_mouth_dark:
            best_mouth_dark = row_dark
            best_mouth_y = y
    mouth_y = best_mouth_y

    # 4. Detect brows: thin dark arch strictly 0.62..0.96 * eye_dx above eye_y
    brow_a = max(top_y + 30, eye_y - int(round(eye_dx * 0.96)))
    brow_b = max(top_y + 32, eye_y - int(round(eye_dx * 0.62)))
    brow_y = eye_y - int(round(eye_dx * 0.80))
    best_brow_score = -1.0
    for y in range(brow_a, brow_b):
        stroke = float((255.0 - lum[y - 2 : y + 3, cx - eye_dx - 16 : cx - eye_dx + 16]).mean())
        below_skin = float(lum[y + 4 : y + 10, cx - eye_dx - 14 : cx - eye_dx + 14].mean())
        if below_skin > 185.0 and stroke > best_brow_score:
            best_brow_score = stroke
            brow_y = y

    cheek_y = eye_y + int(round((mouth_y - eye_y) * 0.48))

    return {
        "top_y": top_y,
        "bot_y": bot_y,
        "cx": cx,
        "brow_y": brow_y,
        "eye_y": eye_y,
        "eye_dx": eye_dx,
        "cheek_y": cheek_y,
        "mouth_y": mouth_y,
        "chin_y": chin_y,
        "neck_y": neck_y,
    }


def sample_skin_at(canvas: Image.Image, x: int, y: int, rx: int = 16, ry: int = 12) -> tuple[int, int, int]:
    """Sample local bright skin tone around (x, y) avoiding dark lineart."""
    arr = np.array(canvas, dtype=np.uint8)
    patch = arr[max(0, y - ry) : min(canvas.height, y + ry), max(0, x - rx) : min(canvas.width, x + rx)]
    valid = patch[patch[:, :, 3] > 200][:, :3]
    if len(valid) == 0:
        return (255, 234, 218)
    lum = valid.mean(axis=1)
    bright = valid[lum > np.percentile(lum, 55)]
    if len(bright) == 0:
        bright = valid
    med = np.median(bright, axis=0)
    return (int(med[0]), int(med[1]), int(med[2]))


# ---------------------------------------------------------------------------
# Clean artist-preserving layer extraction & skin inpainting
# ---------------------------------------------------------------------------

def inpaint_elliptical_skin(
    arr: np.ndarray,
    cx: int,
    cy: int,
    rx: int,
    ry: int,
    ring_pad: int = 6,
) -> None:
    """Inpaint an elliptical region on `arr` (RGBA float32) using smooth vertical skin interpolation."""
    h, w = arr.shape[:2]
    y0, y1 = max(0, cy - ry - 2), min(h, cy + ry + 3)
    x0, x1 = max(0, cx - rx - 2), min(w, cx + rx + 3)

    # Sample top & bottom reference skin strips per column
    for x in range(x0, x1):
        top_strip = arr[max(0, cy - ry - ring_pad) : max(1, cy - ry), x, :3]
        bot_strip = arr[min(h - 1, cy + ry + 1) : min(h, cy + ry + 1 + ring_pad), x, :3]
        top_lum = top_strip.mean(axis=1)
        bot_lum = bot_strip.mean(axis=1)
        top_col = np.median(top_strip[top_lum >= np.percentile(top_lum, 40)], axis=0) if len(top_strip) else np.array([255, 234, 218])
        bot_col = np.median(bot_strip[bot_lum >= np.percentile(bot_lum, 40)], axis=0) if len(bot_strip) else top_col

        for y in range(y0, y1):
            nx = (x - cx) / max(1.0, float(rx))
            ny = (y - cy) / max(1.0, float(ry))
            d = math.hypot(nx, ny)
            if d < 1.15:
                t = np.clip((y - (cy - ry)) / max(1.0, float(2 * ry)), 0.0, 1.0)
                interp_col = top_col * (1.0 - t) + bot_col * t
                blend = float(np.clip((1.15 - d) / 0.35, 0.0, 1.0))
                arr[y, x, :3] = arr[y, x, :3] * (1.0 - blend) + interp_col * blend


def extract_mouth_neutral_and_inpaint(
    head_arr: np.ndarray,
    cx: int,
    mouth_y: int,
    pw: int = 68,
    ph: int = 40,
) -> Image.Image:
    """
    Extract the original artist-drawn gentle smile line onto a transparent patch,
    then cleanly inpaint the full mouth + corner dots on `head_arr` so no ghosting remains.
    """
    x0 = cx - pw // 2
    y0 = mouth_y - ph // 2
    before = head_arr[y0 : y0 + ph, x0 : x0 + pw].copy()

    # Wide ellipse fully covers anime smile corners & lower-lip shadow
    rx = max(30, pw // 2 - 4)
    ry = max(13, ph // 2 - 5)
    inpaint_elliptical_skin(head_arr, cx, mouth_y, rx=rx, ry=ry, ring_pad=6)
    after = head_arr[y0 : y0 + ph, x0 : x0 + pw]

    diff = np.linalg.norm(before[:, :, :3] - after[:, :, :3], axis=2)
    yy, xx = np.mgrid[0:ph, 0:pw]
    ell = np.hypot((xx - pw / 2.0) / float(rx), (yy - ph / 2.0) / float(ry))
    radial = np.clip((1.1 - ell) / 0.25, 0.0, 1.0)
    alpha = np.clip((diff - 5.0) * 7.0, 0.0, 255.0) * radial

    out = np.zeros((ph, pw, 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(before[:, :, :3], 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def extract_brow_and_inpaint(
    head_arr: np.ndarray,
    bx: int,
    by: int,
    pw: int = 64,
    ph: int = 24,
) -> Image.Image:
    """Extract crisp eyebrow lineart pixels and cleanly inpaint forehead skin behind them."""
    x0 = bx - pw // 2
    y0 = by - ph // 2
    patch = head_arr[y0 : y0 + ph, x0 : x0 + pw].copy()
    rgb = patch[:, :, :3]
    lum = rgb.mean(axis=2)

    # Identify brow stroke: dark line near the vertical center of patch,
    # while being careful not to steal thick hair clumps that touch top/bottom edge
    yy, xx = np.mgrid[0:ph, 0:pw]
    ell = np.hypot((xx - pw / 2.0) / (pw * 0.44), (yy - ph / 2.0) / (ph * 0.34))
    inside = ell <= 1.0

    # Local skin tone immediately below the brow
    skin_strip = head_arr[by + 6 : by + 15, bx - 18 : bx + 18, :3]
    skin_lum = skin_strip.mean(axis=2)
    bright_skin = skin_strip[skin_lum > 185]
    skin_col = np.median(bright_skin, axis=0) if len(bright_skin) > 10 else np.array([255.0, 234.0, 218.0])

    # A brow pixel is a thin dark line surrounded vertically by bright skin above or below
    dark_mask = inside & (lum < 155.0) & (patch[:, :, 3] > 200)
    # Only extract pixels that have bright skin within ±7px vertically (excludes solid dark bangs!)
    brow_mask = np.zeros((ph, pw), dtype=bool)
    for col in range(pw):
        for row in range(2, ph - 2):
            if not dark_mask[row, col]:
                continue
            above_bright = bool(lum[max(0, row - 7) : max(1, row - 1), col].max() > 180.0)
            below_bright = bool(lum[min(ph - 1, row + 2) : min(ph, row + 8), col].max() > 180.0)
            if above_bright and below_bright:
                brow_mask[row, col] = True

    # Softly dilate brow extraction by 1px for anti-aliased edges
    brow_alpha = Image.fromarray((brow_mask.astype(np.uint8) * 255), mode="L").filter(
        ImageFilter.GaussianBlur(radius=0.8)
    )
    brow_alpha_arr = np.clip(np.array(brow_alpha, dtype=np.float32) * 1.4, 0, 255)

    # Build extracted brow RGBA
    brow_out = np.zeros((ph, pw, 4), dtype=np.uint8)
    brow_out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    brow_out[:, :, 3] = brow_alpha_arr.astype(np.uint8)

    # Inpaint those exact brow pixels on head_arr with forehead skin color
    inpaint_w = np.clip(brow_alpha_arr / 255.0, 0.0, 1.0)[:, :, None]
    head_arr[y0 : y0 + ph, x0 : x0 + pw, :3] = (
        rgb * (1.0 - inpaint_w) + skin_col[None, None, :] * inpaint_w
    )
    return Image.fromarray(brow_out, mode="RGBA")


def extract_eye_components(
    head_arr: np.ndarray,
    ex: int,
    ey: int,
    skin_rgb: tuple[int, int, int],
    pw: int = 76,
    ph: int = 44,
) -> tuple[Image.Image, Image.Image, Image.Image, Image.Image, Image.Image]:
    """
    Separate an eye into 5 razor-clean anime layers tailored to the EXACT eye pixels:
      1. `sclera`: almond eye-white clip mask (rendered behind iris, also WebGL2 stencil mask)
      2. `iris`: ACTUAL artist-drawn anime iris + pupil + white catchlights (live gaze!)
      3. `lash_frame`: upper/lower eyelashes (rendered over iris so iris slides behind lashes)
      4. `eyelid_closed`: skin-matched closed eye clipped STRICTLY to eye region (zero hair bleed!)
      5. `eyelid_smile`: joyful `⌒` closed smile eye clipped STRICTLY to eye region (zero hair bleed!)
    And cleanly replaces the entire eye interior in `head_arr` with local skin tone so
    sclera/iris/closed lids composite seamlessly with ZERO ghosting or bright halo!
    """
    x0 = ex - pw // 2
    y0 = ey - ph // 2
    patch = head_arr[y0 : y0 + ph, x0 : x0 + pw].copy()
    patch_rgb = patch[:, :, :3]
    patch_lum = patch_rgb.mean(axis=2)

    # 1. Almond sclera mask centered cleanly on the eye opening
    mx = max(7, int(round(pw * 9 / 76)))
    my = max(6, int(round(ph * 8 / 44)))
    s_mask = Image.new("L", (pw, ph), 0)
    mdraw = ImageDraw.Draw(s_mask)
    mdraw.ellipse((mx, my, pw - mx, ph - my), fill=255)
    s_mask_soft = s_mask.filter(ImageFilter.GaussianBlur(radius=1.0))
    s_alpha_norm = np.array(s_mask_soft, dtype=np.float32) / 255.0

    # Shaded anime sclera (soft cool shadow right under upper lash -> pure white below)
    s_arr = np.zeros((ph, pw, 4), dtype=np.uint8)
    for r_i in range(ph):
        t = np.clip((r_i - my) / max(1.0, float(ph - 2 * my)), 0.0, 1.0)
        s_arr[r_i, :, :3] = (
            int(round(224 + 30 * t)),
            int(round(220 + 34 * t)),
            int(round(230 + 25 * t)),
        )
    s_arr[:, :, 3] = np.array(s_mask_soft, dtype=np.uint8)
    sclera = Image.fromarray(s_arr, mode="RGBA")

    # 2. Extract ACTUAL artist-drawn iris centered in the eye
    iris_cx = pw / 2.0
    iris_cy = ph / 2.0 + 0.5
    iris_rx = pw * (18.0 / 76.0)
    iris_ry = ph * (15.0 / 44.0)
    yy, xx = np.mgrid[0:ph, 0:pw]
    dist_iris = np.hypot((xx - iris_cx) / iris_rx, (yy - iris_cy) / iris_ry)
    iris_alpha = np.clip((1.04 - dist_iris) / 0.14, 0.0, 1.0)
    rim_fade = np.where((dist_iris > 0.84) & (patch_lum > 220.0), 0.0, 1.0)
    final_iris_alpha = iris_alpha * s_alpha_norm * rim_fade

    iris_arr = np.zeros((ph, pw, 4), dtype=np.uint8)
    iris_arr[:, :, :3] = np.clip(patch_rgb, 0, 255).astype(np.uint8)
    iris_arr[:, :, 3] = np.clip(final_iris_alpha * 255.0, 0, 255).astype(np.uint8)
    iris_img = Image.fromarray(iris_arr, mode="RGBA")

    # 3. Extract upper/lower lash frame (strictly inside eye contour, never grabbing outer hair!)
    eye_outer = np.hypot((xx - pw / 2.0) / (pw * 0.45), (yy - ph / 2.0) / (ph * 0.44)) <= 1.0
    lash_top_off = ph * (8.5 / 44.0)
    lash_bot_off = ph * (11.5 / 44.0)
    lash_zone = (yy <= iris_cy - lash_top_off) | (yy >= iris_cy + lash_bot_off) | (dist_iris >= 0.96)
    is_lash = eye_outer & lash_zone & (patch_lum < 145.0) & (patch[:, :, 3] > 180)
    lash_mask_img = Image.fromarray((is_lash.astype(np.uint8) * 255), mode="L").filter(
        ImageFilter.GaussianBlur(radius=0.55)
    )
    lash_alpha_norm = np.clip(np.array(lash_mask_img, dtype=np.float32) / 255.0 * 1.35, 0.0, 1.0)
    lash_arr = np.zeros((ph, pw, 4), dtype=np.uint8)
    lash_arr[:, :, :3] = np.clip(patch_rgb, 0, 255).astype(np.uint8)
    lash_arr[:, :, 3] = (lash_alpha_norm * 255.0).astype(np.uint8)
    lash_img = Image.fromarray(lash_arr, mode="RGBA")

    # 4. Cleanly inpaint the eye opening (sclera + lashes) on `head_arr` with local skin tone!
    #    Dilate lash mask by 2px (MaxFilter(5)) so ZERO 1px anti-aliased lash rim peeks under closed eyes!
    cover_mask = np.clip(np.maximum(s_alpha_norm, lash_alpha_norm), 0.0, 1.0)
    cover_dilated = (
        Image.fromarray((cover_mask * 255).astype(np.uint8), mode="L")
        .filter(ImageFilter.MaxFilter(5))
        .filter(ImageFilter.GaussianBlur(radius=1.8))
    )
    cover_w = np.array(cover_dilated, dtype=np.float32) / 255.0

    # Sample local warm cheek skin strictly below the eye opening (never bluish sclera/iris!)
    top_skin = np.array(skin_rgb, dtype=np.float32)
    bot_strip = head_arr[min(CANVAS_H - 1, y0 + ph) : min(CANVAS_H, y0 + ph + 10), x0 + mx : x0 + pw - mx, :3]
    if bot_strip.size > 0:
        b_flat = bot_strip.reshape(-1, 3)
        b_warm = b_flat[(b_flat[:, 0] > 190.0) & (b_flat[:, 1] > 155.0) & ((b_flat[:, 0] - b_flat[:, 2]) > 8.0)]
        if len(b_warm) > 10:
            top_skin = np.median(b_warm, axis=0)

    # Keep cover strictly inside the eye outer ellipse so bangs/side hair stay 100% untouched
    outer_soft = np.clip((1.06 - np.hypot((xx - pw / 2.0) / (pw * 0.46), (yy - ph / 2.0) / (ph * 0.45))) / 0.18, 0.0, 1.0)
    safe_cover_w = np.clip(cover_w * outer_soft, 0.0, 1.0)
    head_arr[y0 : y0 + ph, x0 : x0 + pw, :3] = (
        patch_rgb * (1.0 - safe_cover_w[:, :, None]) + top_skin[None, None, :] * safe_cover_w[:, :, None]
    )

    # 5. Build razor-clean closed eyelid & happy ^^ smile eyelid (pure lineart over clean skin — NO halo!)
    def make_lid(happy_arch: bool) -> Image.Image:
        hi_w, hi_h = pw * 4, ph * 4
        hi = Image.new("RGBA", (hi_w, hi_h), (0, 0, 0, 0))
        hd = ImageDraw.Draw(hi)
        lash_dark = (44, 28, 32, 255)
        lash_soft = (112, 78, 82, 175)
        pad_x = int(round(hi_w * (44.0 / 304.0)))
        if happy_arch:
            # Crisp Japanese anime laughing / winking upward arch (⌒)
            hd.arc((pad_x, int(round(hi_h * 0.27)), hi_w - pad_x, int(round(hi_h * 1.19))), start=202, end=338, fill=lash_dark, width=18)
            hd.arc((pad_x - 2, int(round(hi_h * 0.23)), hi_w - pad_x + 2, int(round(hi_h * 1.15))), start=208, end=332, fill=lash_soft, width=7)
        else:
            # Calm anime resting closed eyelid (◡) with subtle double-lid crease above
            hd.arc((pad_x, int(round(hi_h * 0.14)), hi_w - pad_x, int(round(hi_h * 0.83))), start=18, end=162, fill=lash_dark, width=16)
            hd.arc((pad_x + 10, int(round(hi_h * 0.06)), hi_w - pad_x - 10, int(round(hi_h * 0.68))), start=202, end=338, fill=lash_soft, width=5)
        return hi.resize((pw, ph), Image.Resampling.LANCZOS)

    return sclera, iris_img, lash_img, make_lid(False), make_lid(True)


def make_open_mouth_anime(w: int = 68, h: int = 40) -> Image.Image:
    """Crisp, happy D-shaped 4x-supersampled Japanese anime speaking/smiling mouth."""
    hi = Image.new("RGBA", (w * 4, h * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(hi)
    cx, cy = w * 2, h * 2
    rx, ry = 62, 42  # ~31x21px at 1x -> joyful natural anime open mouth

    # Rounded D-shape: flatter happy upper lip, warm curved lower lip
    d.chord((cx - rx, cy - ry - 12, cx + rx, cy + ry), start=0, end=180, fill=(202, 86, 106, 255))
    d.pieslice((cx - rx, cy - ry - 12, cx + rx, cy + ry), start=0, end=180, fill=(202, 86, 106, 255))
    # Soft coral tongue highlight inside lower mouth
    d.chord((cx - rx + 14, cy - 8, cx + rx - 14, cy + ry - 4), start=10, end=170, fill=(242, 148, 162, 245))
    # Crisp upper white teeth band right under top lip
    d.rectangle((cx - rx + 12, cy - 10, cx + rx - 12, cy + 4), fill=(255, 250, 248, 245))
    # Clean anime upper lip smile curve & lower lip contour
    d.arc((cx - rx - 4, cy - 30, cx + rx + 4, cy + 8), start=12, end=168, fill=(76, 40, 46, 255), width=10)
    d.arc((cx - rx, cy - ry - 12, cx + rx, cy + ry), start=8, end=172, fill=(108, 56, 64, 235), width=8)
    return hi.resize((w, h), Image.Resampling.LANCZOS)


def make_sad_pout_mouth_anime(w: int = 68, h: int = 40) -> Image.Image:
    """Crisp 4x-supersampled Japanese anime downturned/pouty closed mouth."""
    hi = Image.new("RGBA", (w * 4, h * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(hi)
    cx, cy = w * 2, h * 2
    d.arc((cx - 56, cy - 8, cx + 56, cy + 56), start=205, end=335, fill=(84, 46, 52, 255), width=9)
    d.arc((cx - 22, cy + 16, cx + 22, cy + 34), start=20, end=160, fill=(224, 175, 168, 155), width=6)
    return hi.resize((w, h), Image.Resampling.LANCZOS)


def make_blush_anime(w: int = 210, h: int = 48) -> Image.Image:
    """Delicate rosy anime cheek blush (blurs ONLY alpha channel so ZERO gray/black halo!)."""
    # Blur alpha in L-mode so RGB stays pure warm rosy pink everywhere
    alpha_mask = Image.new("L", (w, h), 0)
    ad = ImageDraw.Draw(alpha_mask)
    ad.ellipse((14, 10, 70, h - 8), fill=140)
    ad.ellipse((w - 70, 10, w - 14, h - 8), fill=140)
    alpha_mask = alpha_mask.filter(ImageFilter.GaussianBlur(radius=8.0))

    pink = Image.new("RGBA", (w, h), (255, 134, 156, 255))
    pink.putalpha(alpha_mask)

    hi = Image.new("RGBA", (w * 4, h * 4), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hi)
    for x in (30, 40, 50, w - 50, w - 40, w - 30):
        hd.line((x * 4 - 10, 30 * 4, x * 4 + 10, 19 * 4), fill=(246, 104, 132, 165), width=6)
    return Image.alpha_composite(pink, hi.resize((w, h), Image.Resampling.LANCZOS))


def make_heart_fx(w: int = 80, h: int = 72) -> Image.Image:
    hi = Image.new("RGBA", (w * 4, h * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(hi)
    d.ellipse((40, 40, 168, 168), fill=(255, 102, 142, 255))
    d.ellipse((152, 40, 280, 168), fill=(255, 102, 142, 255))
    d.polygon([(48, 120), (272, 120), (160, 258)], fill=(255, 102, 142, 255))
    d.ellipse((74, 66, 114, 98), fill=(255, 228, 238, 210))
    return hi.resize((w, h), Image.Resampling.LANCZOS)


def make_sweat_fx(w: int = 44, h: int = 64) -> Image.Image:
    hi = Image.new("RGBA", (w * 4, h * 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(hi)
    d.ellipse((24, 104, 152, 232), fill=(143, 211, 255, 240), outline=(82, 156, 220, 255), width=8)
    d.polygon([(32, 144), (144, 144), (88, 24)], fill=(143, 211, 255, 240))
    d.ellipse((56, 136, 84, 178), fill=(238, 250, 255, 220))
    return hi.resize((w, h), Image.Resampling.LANCZOS)


def slice_head_and_body(canvas: Image.Image, neck_y: int, overlap: int = 20) -> tuple[Image.Image, Image.Image]:
    """Split portrait into head and body layers with smooth feathered overlap at the neck."""
    arr = np.array(canvas, dtype=np.float32)
    h = arr.shape[0]
    ys = np.arange(h, dtype=np.float32)[:, None]

    h_start = neck_y - overlap * 0.4
    h_end = neck_y + overlap * 0.9
    head_mask = np.clip((h_end - ys) / max(1.0, h_end - h_start), 0.0, 1.0)
    head_arr = arr.copy()
    head_arr[:, :, 3] *= head_mask

    b_start = neck_y - overlap * 0.9
    b_end = neck_y + overlap * 0.3
    body_mask = np.clip((ys - b_start) / max(1.0, b_end - b_start), 0.0, 1.0)
    body_arr = arr.copy()
    body_arr[:, :, 3] *= body_mask

    return (
        Image.fromarray(np.clip(head_arr, 0, 255).astype(np.uint8), mode="RGBA"),
        Image.fromarray(np.clip(body_arr, 0, 255).astype(np.uint8), mode="RGBA"),
    )


# ---------------------------------------------------------------------------
# @ikijs/format Mesh, 2D Warp Deformer, Physics, Expressions & Motions builders
# ---------------------------------------------------------------------------

def make_grid_mesh(cols: int, rows: int) -> dict[str, list[float] | list[int]]:
    """Generate a CCW triangle grid mesh in local [-0.5, +0.5] (+y up) with 0..1 UVs."""
    vertices: list[float] = []
    uvs: list[float] = []
    for r in range(rows + 1):
        v = r / rows
        vy = round(0.5 - v, 6)
        for c in range(cols + 1):
            u = c / cols
            vx = round(u - 0.5, 6)
            vertices.extend([vx, vy])
            uvs.extend([round(u, 6), round(v, 6)])

    indices: list[int] = []
    stride = cols + 1
    for r in range(rows):
        for c in range(cols):
            tl = r * stride + c
            tr = tl + 1
            bl = (r + 1) * stride + c
            br = bl + 1
            indices.extend([tl, bl, tr, tr, bl, br])

    return {"vertices": vertices, "uvs": uvs, "indices": indices}


def make_body_braid_warp(cols: int, rows: int, braid_side_sign: float = 1.0) -> list[dict[str, Any]]:
    """
    Create seamless per-vertex mesh warps on the body layer:
      - ParamBraidSway gently swings the side braid & upper-right hair locks
      - ParamBreath subtly expands the ribcage/shoulders
    """
    def braid_offsets(swing: float) -> list[float]:
        out: list[float] = []
        for r in range(rows + 1):
            v = r / rows  # 0 top .. 1 bottom
            for c in range(cols + 1):
                u = c / cols  # 0 left .. 1 right
                # Braid lives around u=0.56..0.72 (viewer right), v=0.40..0.68
                in_braid_x = max(0.0, 1.0 - abs(u - (0.5 + 0.14 * braid_side_sign)) / 0.13)
                in_braid_y = max(0.0, (v - 0.39) / 0.28) if v <= 0.67 else max(0.0, 1.0 - (v - 0.67) / 0.08)
                w = in_braid_x * min(1.0, in_braid_y)
                dx = round(swing * 0.022 * w, 6)
                dy = round(-abs(swing) * 0.004 * w, 6)
                out.extend([dx, dy])
        return out

    return [
        {
            "parameter": "ParamBraidSway",
            "keyforms": [
                {"value": -10, "offsets": braid_offsets(-1.0)},
                {"value": 0, "offsets": braid_offsets(0.0)},
                {"value": 10, "offsets": braid_offsets(1.0)},
            ],
        }
    ]


def make_head_hair_warp(cols: int, rows: int) -> list[dict[str, Any]]:
    """Seamless mesh warp on head_base so hair bangs, ribbons, and side locks sway with spring physics."""
    def hair_offsets(swing: float) -> list[float]:
        out: list[float] = []
        for r in range(rows + 1):
            v = r / rows  # 0 top .. 1 bottom
            for c in range(cols + 1):
                u = c / cols
                # Affect outer hair, side ribbons (|u - 0.5| > 0.11), and top headband gently
                dist_x = abs(u - 0.5)
                hair_w = min(1.0, max(0.0, (dist_x - 0.09) / 0.18)) * (1.0 if v < 0.48 else 0.0)
                # Subtle bangs sway at top of forehead
                top_w = max(0.0, 1.0 - abs(v - 0.18) / 0.14) * max(0.0, 1.0 - dist_x / 0.24) * 0.45
                w = min(1.0, hair_w + top_w)
                dx = round(swing * 0.016 * w, 6)
                dy = round(-abs(swing) * 0.003 * w, 6)
                out.extend([dx, dy])
        return out

    return [
        {
            "parameter": "ParamHairFront",
            "keyforms": [
                {"value": -10, "offsets": hair_offsets(-1.0)},
                {"value": 0, "offsets": hair_offsets(0.0)},
                {"value": 10, "offsets": hair_offsets(1.0)},
            ],
        }
    ]


def make_head_25d_warp_deformer(
    parent_id: str,
    neck_iki_y: float = 44.0,
    mouth_iki_y: float = 95.0,
    eye_iki_y: float = 173.0,
) -> dict[str, Any]:
    """
    Build an authentic 2.5D head-turn warp2d deformer (4x6 anatomical lattice spanning
    the full canvas so every head/face/eye/brow/mouth vertex sits strictly inside the grid).

    Crucially, rows at and below the neck seam (`y <= neck_iki_y + 14`) have ZERO offset
    so the neck and upper braid stay 100% locked onto the body's spine axis at every pose,
    while the upper face/eyes/nose receive smooth cylindrical 2.5D parallax.
    """
    cols, rows = 4, 6
    x_min, x_max = -420.0, 420.0

    # Strictly decreasing anatomical rows (top -> bottom)
    neck_pin_y = round(neck_iki_y + 14.0, 2)
    collar_pin_y = round(neck_iki_y - 24.0, 2)
    mouth_row_y = round(max(neck_pin_y + 24.0, mouth_iki_y), 2)
    eye_row_y = round(max(mouth_row_y + 42.0, eye_iki_y), 2)
    crown_row_y = round(max(eye_row_y + 120.0, 320.0), 2)
    row_ys = [500.0, crown_row_y, eye_row_y, mouth_row_y, neck_pin_y, collar_pin_y, -500.0]
    row_weights = [0.50, 0.80, 1.00, 0.52, 0.0, 0.0, 0.0]

    # Row 0 = TOP (largest y), strictly decreasing; Col 0 = LEFT (smallest x), strictly increasing
    points: list[float] = []
    for py in row_ys:
        for c in range(cols + 1):
            px = x_min + (x_max - x_min) * (c / cols)
            points.extend([round(px, 2), round(py, 2)])

    values_x = [-30, 0, 30]
    values_y = [-30, 0, 30]
    keyforms2d: list[dict[str, list[float]]] = []

    for vy_val in values_y:
        ny = vy_val / 30.0  # -1..+1
        for vx_val in values_x:
            nx = vx_val / 30.0  # -1..+1
            offsets: list[float] = []
            for r in range(rows + 1):
                head_weight = row_weights[r]
                for c in range(cols + 1):
                    u = c / cols
                    # Central columns (face front) shift MORE than outer columns (cylindrical 2.5D turn)
                    center_bell = math.sin(u * math.pi)
                    dx = nx * (4.0 + 8.5 * center_bell) * head_weight
                    # Subtle vertical pitch + perspective tilt across left/right sides on head turn
                    dy = (ny * (3.0 + 5.5 * center_bell) + nx * (u - 0.5) * 3.5) * head_weight
                    offsets.extend([round(dx, 2), round(dy, 2)])
            keyforms2d.append({"offsets": offsets})

    return {
        "kind": "warp",
        "id": "def_head_warp",
        "parent": parent_id,
        "grid": {"cols": cols, "rows": rows, "points": points},
        "warp2d": {
            "parameter": "ParamAngleX",
            "parameterY": "ParamAngleY",
            "valuesX": values_x,
            "valuesY": values_y,
            "keyforms2d": keyforms2d,
        },
    }


def px_to_iki_x(px: float) -> float:
    return round(px - CANVAS_W / 2.0, 2)


def px_to_iki_y(py: float) -> float:
    return round(CANVAS_H / 2.0 - py, 2)


def img_to_data_uri(
    img: Image.Image,
    fmt: str = "webp",
    *,
    lossless: bool = False,
    quality: int = 92,
) -> str:
    """Encode PIL RGBA image to an embedded data: URI (WebP with alpha by default for ~5x smaller rigs)."""
    buf = io.BytesIO()
    norm = fmt.lower().strip()
    if norm == "webp":
        img.save(
            buf,
            format="WEBP",
            lossless=lossless,
            quality=quality,
            method=6,
        )
        mime = "image/webp"
    else:
        img.save(buf, format="PNG", optimize=True)
        mime = "image/png"
    return f"data:{mime};base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def build_expressions() -> list[dict[str, Any]]:
    """All 16 CANONICAL_EMOTIONS with rich eyes, smile-eyes, brows, mouths, blush, and FX."""
    return [
        {
            "id": "neutral",
            "description": "Espressione neutra calma e dolce",
            "parameters": [
                {"parameter": "ParamEyeLOpen", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamEyeLSmile", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamEyeRSmile", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.25, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.1, "blend": "overwrite"},
                {"parameter": "ParamHeart", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamSweat", "value": 0.0, "blend": "overwrite"},
            ],
        },
        {
            "id": "smile",
            "description": "Sorriso dolce e accogliente",
            "parameters": [
                {"parameter": "ParamEyeLOpen", "value": 0.92, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.92, "blend": "overwrite"},
                {"parameter": "ParamEyeLSmile", "value": 0.25, "blend": "overwrite"},
                {"parameter": "ParamEyeRSmile", "value": 0.25, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.25, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.25, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.35, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.85, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.35, "blend": "overwrite"},
            ],
        },
        {
            "id": "laugh",
            "description": "Risata felice con occhi a mezzaluna",
            "parameters": [
                {"parameter": "ParamEyeLOpen", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamEyeLSmile", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamEyeRSmile", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.55, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.55, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.85, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.55, "blend": "overwrite"},
            ],
        },
        {
            "id": "shy",
            "description": "Timida con rossore",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": -4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.82, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.82, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.25, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.25, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": -0.45, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": -0.45, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.15, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.92, "blend": "overwrite"},
            ],
        },
        {
            "id": "surprised",
            "description": "Sorpresa con occhi spalancati e bocca a O",
            "parameters": [
                {"parameter": "ParamAngleY", "value": 4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.95, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.95, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.88, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.65, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.2, "blend": "overwrite"},
            ],
        },
        {
            "id": "sad",
            "description": "Triste con sopracciglia abbassate",
            "parameters": [
                {"parameter": "ParamAngleY", "value": -5, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.68, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.68, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.55, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.55, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": -0.85, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": -0.85, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.85, "blend": "overwrite"},
            ],
        },
        {
            "id": "angry",
            "description": "Irritata con sopracciglia aggrottate",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": 3, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.85, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.85, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.65, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.65, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": 0.95, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": 0.95, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.9, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.45, "blend": "overwrite"},
            ],
        },
        {
            "id": "smitten",
            "description": "Innamorata e affettuosa",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": 4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.78, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.78, "blend": "overwrite"},
                {"parameter": "ParamEyeLSmile", "value": 0.5, "blend": "overwrite"},
                {"parameter": "ParamEyeRSmile", "value": 0.5, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.3, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.3, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.28, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.9, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.95, "blend": "overwrite"},
                {"parameter": "ParamHeart", "value": 1.0, "blend": "overwrite"},
            ],
        },
        {
            "id": "thinking",
            "description": "Pensierosa con sguardo verso l'alto",
            "parameters": [
                {"parameter": "ParamAngleX", "value": 5, "blend": "add"},
                {"parameter": "ParamAngleZ", "value": 3, "blend": "add"},
                {"parameter": "ParamEyeBallX", "value": 0.6, "blend": "overwrite"},
                {"parameter": "ParamEyeBallY", "value": 0.55, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.55, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.2, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.2, "blend": "overwrite"},
            ],
        },
        {
            "id": "sleepy",
            "description": "Assonnata con palpebre socchiuse",
            "parameters": [
                {"parameter": "ParamAngleY", "value": -4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.28, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.28, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.18, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.3, "blend": "overwrite"},
            ],
        },
        {
            "id": "smug",
            "description": "Complice e sicura di sé",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": 3, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.72, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.78, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.45, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.25, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": 0.5, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.75, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.3, "blend": "overwrite"},
            ],
        },
        {
            "id": "wink",
            "description": "Occhiolino giocoso",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": 4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamEyeLSmile", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": 0.35, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": 0.45, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.4, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": 0.9, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.48, "blend": "overwrite"},
            ],
        },
        {
            "id": "speechless",
            "description": "Senza parole con gocciolina",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": -4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.75, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.75, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.75, "blend": "overwrite"},
                {"parameter": "ParamSweat", "value": 0.9, "blend": "overwrite"},
            ],
        },
        {
            "id": "embarrassed",
            "description": "Imbarazzata con rossore intenso e gocciolina",
            "parameters": [
                {"parameter": "ParamAngleZ", "value": -4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.72, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.72, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.35, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": -0.65, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": -0.65, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 1.0, "blend": "overwrite"},
                {"parameter": "ParamSweat", "value": 0.9, "blend": "overwrite"},
            ],
        },
        {
            "id": "puffed",
            "description": "Imbronciata con guance gonfie",
            "parameters": [
                {"parameter": "ParamAngleX", "value": -6, "blend": "add"},
                {"parameter": "ParamAngleZ", "value": -3, "blend": "add"},
                {"parameter": "ParamBrowLY", "value": -0.45, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.45, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": 0.7, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": 0.7, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.95, "blend": "overwrite"},
                {"parameter": "ParamCheek", "value": 0.75, "blend": "overwrite"},
            ],
        },
        {
            "id": "wronged",
            "description": "Ferita / offesa",
            "parameters": [
                {"parameter": "ParamAngleY", "value": -4, "blend": "add"},
                {"parameter": "ParamEyeLOpen", "value": 0.65, "blend": "overwrite"},
                {"parameter": "ParamEyeROpen", "value": 0.65, "blend": "overwrite"},
                {"parameter": "ParamBrowLY", "value": -0.5, "blend": "overwrite"},
                {"parameter": "ParamBrowRY", "value": -0.5, "blend": "overwrite"},
                {"parameter": "ParamBrowLAngle", "value": -0.9, "blend": "overwrite"},
                {"parameter": "ParamBrowRAngle", "value": -0.9, "blend": "overwrite"},
                {"parameter": "ParamMouthOpenY", "value": 0.0, "blend": "overwrite"},
                {"parameter": "ParamMouthForm", "value": -0.85, "blend": "overwrite"},
                {"parameter": "ParamSweat", "value": 0.65, "blend": "overwrite"},
            ],
        },
    ]


def build_motions() -> dict[str, list[dict[str, Any]]]:
    """12 lively one-shot animated gesture clips (balanced around the spine axis)."""
    return {
        "Nod": [
            {
                "description": "Warm conversational nod",
                "duration": 1.1,
                "fadeIn": 0.15,
                "fadeOut": 0.25,
                "curves": [
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.28, -9], [0.58, 3], [0.85, -4], [1.1, 0]]},
                    {"parameter": "ParamBodyAngleY", "keys": [[0.0, 0], [0.32, -2.5], [0.7, 1.2], [1.1, 0]]},
                ],
            }
        ],
        "Happy": [
            {
                "description": "Cheerful head tilt and happy bounce",
                "duration": 1.5,
                "fadeIn": 0.2,
                "fadeOut": 0.35,
                "curves": [
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.35, 7], [0.85, -5], [1.25, 3], [1.5, 0]]},
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.25, 6], [0.55, -2], [0.9, 5], [1.5, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.4, 3], [0.95, -2], [1.5, 0]]},
                ],
            }
        ],
        "Laugh": [
            {
                "description": "Rhythmic joyful laugh bounce",
                "duration": 1.7,
                "fadeIn": 0.15,
                "fadeOut": 0.35,
                "curves": [
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.2, 7], [0.45, -5], [0.72, 6], [1.0, -4], [1.3, 4], [1.7, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.35, 5], [0.85, -5], [1.3, 3], [1.7, 0]]},
                    {"parameter": "ParamBodyAngleY", "keys": [[0.0, 0], [0.22, 3], [0.48, -1.5], [0.75, 3], [1.1, -1.5], [1.7, 0]]},
                ],
            }
        ],
        "Shy": [
            {
                "description": "Shy tilt away with timid glance",
                "duration": 1.9,
                "fadeIn": 0.25,
                "fadeOut": 0.4,
                "curves": [
                    {"parameter": "ParamAngleX", "keys": [[0.0, 0], [0.45, -10], [1.15, -7], [1.9, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.45, -7], [1.25, -5], [1.9, 0]]},
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.5, -6], [1.3, -3.5], [1.9, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.48, -2.5], [1.25, -1.8], [1.9, 0]]},
                    {"parameter": "ParamEyeBallX", "keys": [[0.0, 0], [0.45, 0.7], [1.2, 0.45], [1.9, 0]]},
                ],
            }
        ],
        "Surprised": [
            {
                "description": "Startled upward jump and recoil",
                "duration": 1.1,
                "fadeIn": 0.08,
                "fadeOut": 0.3,
                "curves": [
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.16, 10], [0.45, 6], [1.1, 0]]},
                    {"parameter": "ParamBodyAngleY", "keys": [[0.0, 0], [0.16, 4.5], [0.48, 1.5], [1.1, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.18, -3.5], [0.55, 2], [1.1, 0]]},
                ],
            }
        ],
        "Sad": [
            {
                "description": "Gentle drooping sigh",
                "duration": 2.0,
                "fadeIn": 0.35,
                "fadeOut": 0.45,
                "curves": [
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.65, -9], [1.35, -7], [2.0, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.7, -4], [1.4, -2.5], [2.0, 0]]},
                    {"parameter": "ParamBodyAngleY", "keys": [[0.0, 0], [0.7, -3.5], [1.4, -2], [2.0, 0]]},
                ],
            }
        ],
        "Angry": [
            {
                "description": "Crisp annoyed head shake",
                "duration": 1.2,
                "fadeIn": 0.12,
                "fadeOut": 0.25,
                "curves": [
                    {"parameter": "ParamAngleX", "keys": [[0.0, 0], [0.2, -11], [0.45, 11], [0.7, -8], [0.95, 5], [1.2, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.22, -3.5], [0.5, 4], [0.85, -2], [1.2, 0]]},
                    {"parameter": "ParamBodyAngleX", "keys": [[0.0, 0], [0.25, -2.5], [0.55, 2.5], [1.2, 0]]},
                ],
            }
        ],
        "Smitten": [
            {
                "description": "Dreamy affectionate sway",
                "duration": 2.1,
                "fadeIn": 0.3,
                "fadeOut": 0.45,
                "curves": [
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.55, 8], [1.25, -6], [1.75, 4.5], [2.1, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.6, 3.2], [1.3, -2.5], [2.1, 0]]},
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.5, 4], [1.2, 2], [2.1, 0]]},
                ],
            }
        ],
        "Thinking": [
            {
                "description": "Curious pondering head tilt",
                "duration": 1.8,
                "fadeIn": 0.25,
                "fadeOut": 0.4,
                "curves": [
                    {"parameter": "ParamAngleX", "keys": [[0.0, 0], [0.55, 10], [1.25, 8], [1.8, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.55, 7], [1.25, 5.5], [1.8, 0]]},
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.55, 5], [1.25, 4], [1.8, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.55, 2.5], [1.25, 2.0], [1.8, 0]]},
                ],
            }
        ],
        "Wink": [
            {
                "description": "Playful wink and head tilt",
                "duration": 1.3,
                "fadeIn": 0.15,
                "fadeOut": 0.3,
                "curves": [
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.3, 8], [0.8, 6], [1.3, 0]]},
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.25, 5], [0.7, 2], [1.3, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.35, 3], [1.3, 0]]},
                ],
            }
        ],
        "Sleepy": [
            {
                "description": "Slow drowsy head droop",
                "duration": 2.4,
                "fadeIn": 0.4,
                "fadeOut": 0.5,
                "curves": [
                    {"parameter": "ParamAngleY", "keys": [[0.0, 0], [0.9, -10], [1.5, -12], [1.9, -4], [2.4, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.95, 5.5], [1.6, 6.5], [2.4, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [1.0, 2], [1.6, 2.5], [2.4, 0]]},
                ],
            }
        ],
        "Puffed": [
            {
                "description": "Sulky head turn away",
                "duration": 1.6,
                "fadeIn": 0.15,
                "fadeOut": 0.35,
                "curves": [
                    {"parameter": "ParamAngleX", "keys": [[0.0, 0], [0.3, -12], [1.1, -10], [1.6, 0]]},
                    {"parameter": "ParamAngleZ", "keys": [[0.0, 0], [0.3, -5], [1.1, -4], [1.6, 0]]},
                    {"parameter": "ParamBodyAngleZ", "keys": [[0.0, 0], [0.35, -2], [1.1, -1.5], [1.6, 0]]},
                    {"parameter": "ParamEyeBallX", "keys": [[0.0, 0], [0.35, 0.75], [1.1, 0.65], [1.6, 0]]},
                ],
            }
        ],
    }


def build_iki_model(
    name: str,
    tex_sources: list[str],
    lm: dict[str, int],
    *,
    eye_w: int = 76,
    eye_h: int = 44,
    mouth_w: int = 68,
    mouth_h: int = 40,
    rig_version: str = "python-25d-anime-v5",
) -> dict[str, Any]:
    """Assemble full 2.5D @ikijs/format v1 model with deformers, warp2d, clipping, physics & motions."""
    # Side convention: character LEFT = +x (screen right), character RIGHT = -x (screen left)
    cx = lm["cx"]
    eye_dx = lm["eye_dx"]
    eye_y = lm["eye_y"]
    brow_y = lm["brow_y"]
    cheek_y = lm["cheek_y"]
    mouth_y = lm["mouth_y"]
    neck_y = lm["neck_y"]

    eye_r_x = px_to_iki_x(cx - eye_dx)  # negative (screen left)
    eye_l_x = px_to_iki_x(cx + eye_dx)  # positive (screen right)
    eye_iki_y = px_to_iki_y(eye_y)
    brow_iki_y = px_to_iki_y(brow_y)
    cheek_iki_y = px_to_iki_y(cheek_y)
    mouth_iki_x = px_to_iki_x(cx)
    mouth_iki_y = px_to_iki_y(mouth_y)
    neck_iki_y = px_to_iki_y(neck_y)

    # Mesh primitives (all warp-deformed parts MUST carry a mesh!)
    body_mesh = make_grid_mesh(8, 8)
    head_mesh = make_grid_mesh(12, 16)
    small_mesh = make_grid_mesh(4, 4)

    # Texture index table (16 textures):
    #  0: body.png
    #  1: head_base.png
    #  2: sclera_right.png
    #  3: sclera_left.png
    #  4: iris_right.png
    #  5: iris_left.png
    #  6: lash_right.png
    #  7: lash_left.png
    #  8: eyelid_closed.png
    #  9: eyelid_smile.png
    # 10: brow_right.png
    # 11: brow_left.png
    # 12: mouth_neutral.png
    # 13: mouth_open.png
    # 14: mouth_sad.png
    # 15: blush.png
    # 16: fx_heart.png
    # 17: fx_sweat.png

    return {
        "version": 1,
        "name": name,
        "generator": {
            "tool": "offline-ai-companion",
            "rigger": rig_version,
        },
        "canvas": {"width": CANVAS_W, "height": CANVAS_H},
        "parameters": [
            {"id": "ParamAngleX", "min": -30, "max": 30, "default": 0},
            {"id": "ParamAngleY", "min": -30, "max": 30, "default": 0},
            {"id": "ParamAngleZ", "min": -30, "max": 30, "default": 0},
            {"id": "ParamBodyAngleX", "min": -10, "max": 10, "default": 0},
            {"id": "ParamBodyAngleY", "min": -10, "max": 10, "default": 0},
            {"id": "ParamBodyAngleZ", "min": -10, "max": 10, "default": 0},
            {"id": "ParamEyeLOpen", "min": 0, "max": 1, "default": 1},
            {"id": "ParamEyeROpen", "min": 0, "max": 1, "default": 1},
            {"id": "ParamEyeLSmile", "min": 0, "max": 1, "default": 0},
            {"id": "ParamEyeRSmile", "min": 0, "max": 1, "default": 0},
            {"id": "ParamEyeBallX", "min": -1, "max": 1, "default": 0},
            {"id": "ParamEyeBallY", "min": -1, "max": 1, "default": 0},
            {"id": "ParamBrowLY", "min": -1, "max": 1, "default": 0},
            {"id": "ParamBrowRY", "min": -1, "max": 1, "default": 0},
            {"id": "ParamBrowLAngle", "min": -1, "max": 1, "default": 0},
            {"id": "ParamBrowRAngle", "min": -1, "max": 1, "default": 0},
            {"id": "ParamMouthOpenY", "min": 0, "max": 1, "default": 0},
            {"id": "ParamMouthForm", "min": -1, "max": 1, "default": 0.25},
            {"id": "ParamCheek", "min": 0, "max": 1, "default": 0.1},
            {"id": "ParamBreath", "min": 0, "max": 1, "default": 0},
            {"id": "ParamAmbientSway", "min": -1, "max": 1, "default": 0},
            {"id": "ParamHairFront", "min": -10, "max": 10, "default": 0},
            {"id": "ParamBraidSway", "min": -10, "max": 10, "default": 0},
            {"id": "ParamHeart", "min": 0, "max": 1, "default": 0},
            {"id": "ParamSweat", "min": 0, "max": 1, "default": 0},
        ],
        "deformers": [
            {
                "kind": "matrix",
                "id": "def_body",
                "pivot": {"x": 0, "y": -380},
                "bindings": [
                    {"parameter": "ParamBreath", "channel": "translateY", "from": 0, "to": 7},
                    {"parameter": "ParamBreath", "channel": "scaleY", "from": 0.0, "to": 0.012},
                    {"parameter": "ParamBodyAngleX", "channel": "translateX", "from": -10, "to": 10},
                    {"parameter": "ParamBodyAngleY", "channel": "translateY", "from": -10, "to": 10},
                    {"parameter": "ParamBodyAngleZ", "channel": "rotate", "from": 5, "to": -5},
                    {"parameter": "ParamAmbientSway", "channel": "rotate", "from": -1.4, "to": 1.4},
                ],
            },
            {
                "kind": "matrix",
                "id": "def_head",
                "parent": "def_body",
                "pivot": {"x": mouth_iki_x, "y": round(neck_iki_y - 4.0, 2)},
                "bindings": [
                    {"parameter": "ParamAngleY", "channel": "translateY", "from": -1.8, "to": 1.8},
                    # StandardParameter.AngleZ: positive = CW on screen = negative CCW rotate!
                    {"parameter": "ParamAngleZ", "channel": "rotate", "from": 6.0, "to": -6.0},
                ],
            },
            make_head_25d_warp_deformer(
                "def_head",
                neck_iki_y=neck_iki_y,
                mouth_iki_y=mouth_iki_y,
                eye_iki_y=eye_iki_y,
            ),
        ],
        "textures": [{"source": src} for src in tex_sources],
        "parts": [
            # 1. Body (with seamless braid physics warp!)
            {
                "id": "body",
                "deformer": "def_body",
                "color": [1, 1, 1, 1],
                "width": CANVAS_W,
                "height": CANVAS_H,
                "transform": {"x": 0, "y": 0},
                "order": 1,
                "texture": {"index": 0, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": body_mesh,
                "warps": make_body_braid_warp(8, 8, braid_side_sign=1.0),
            },
            # 2. Head base (inpainted eyes/brows/mouth, with hair sway physics + 2.5D head turn warp!)
            {
                "id": "head_base",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": CANVAS_W,
                "height": CANVAS_H,
                "transform": {"x": 0, "y": 0},
                "order": 2,
                "texture": {"index": 1, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": head_mesh,
                "warps": make_head_hair_warp(12, 16),
            },
            # 3. Blush
            {
                "id": "blush",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": 210,
                "height": 48,
                "transform": {"x": mouth_iki_x, "y": cheek_iki_y},
                "order": 3,
                "texture": {"index": 15, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamCheek", "channel": "opacity", "from": 0.0, "to": 0.85},
                ],
            },
            # 4. Sclera clip masks (character RIGHT = screen left, character LEFT = screen right)
            {
                "id": "sclera_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_r_x, "y": eye_iki_y},
                "order": 4,
                "texture": {"index": 2, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeROpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamEyeROpen", "channel": "scaleY", "from": -0.88, "to": 0.0},
                ],
            },
            {
                "id": "sclera_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_l_x, "y": eye_iki_y},
                "order": 4,
                "texture": {"index": 3, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeLOpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamEyeLOpen", "channel": "scaleY", "from": -0.88, "to": 0.0},
                ],
            },
            # 5. Real extracted anime irises (stencil-clipped inside sclera, live gaze!)
            {
                "id": "iris_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_r_x, "y": eye_iki_y},
                "order": 5,
                "texture": {"index": 4, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "clip": {"masks": ["sclera_right"]},
                "bindings": [
                    {"parameter": "ParamEyeBallX", "channel": "translateX", "from": -7.5, "to": 7.5},
                    {"parameter": "ParamEyeBallY", "channel": "translateY", "from": -4.5, "to": 4.5},
                    {"parameter": "ParamEyeROpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            {
                "id": "iris_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_l_x, "y": eye_iki_y},
                "order": 5,
                "texture": {"index": 5, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "clip": {"masks": ["sclera_left"]},
                "bindings": [
                    {"parameter": "ParamEyeBallX", "channel": "translateX", "from": -7.5, "to": 7.5},
                    {"parameter": "ParamEyeBallY", "channel": "translateY", "from": -4.5, "to": 4.5},
                    {"parameter": "ParamEyeLOpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            # 6. Original artist eyelash frames on top of irises
            {
                "id": "lash_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_r_x, "y": eye_iki_y},
                "order": 6,
                "texture": {"index": 6, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeROpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            {
                "id": "lash_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_l_x, "y": eye_iki_y},
                "order": 6,
                "texture": {"index": 7, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeLOpen", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            # 7. Closed eyelids (blink / sleepy / wink) + joyful ^^ smile eyes
            {
                "id": "eyelid_closed_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_r_x, "y": eye_iki_y},
                "order": 7,
                "texture": {"index": 8, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeROpen", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamEyeRSmile", "channel": "opacity", "from": 1.0, "to": 0.0},
                ],
            },
            {
                "id": "eyelid_closed_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_l_x, "y": eye_iki_y},
                "order": 7,
                "texture": {"index": 8, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeLOpen", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamEyeLSmile", "channel": "opacity", "from": 1.0, "to": 0.0},
                ],
            },
            {
                "id": "eyelid_smile_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_r_x, "y": eye_iki_y},
                "order": 7,
                "texture": {"index": 9, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeROpen", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamEyeRSmile", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            {
                "id": "eyelid_smile_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": eye_w,
                "height": eye_h,
                "transform": {"x": eye_l_x, "y": eye_iki_y},
                "order": 7,
                "texture": {"index": 9, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamEyeLOpen", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamEyeLSmile", "channel": "opacity", "from": 0.0, "to": 1.0},
                ],
            },
            # 8. Real extracted animated eyebrows
            {
                "id": "brow_right",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": 64,
                "height": 24,
                "transform": {"x": eye_r_x, "y": brow_iki_y},
                "order": 8,
                "texture": {"index": 10, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamBrowRY", "channel": "translateY", "from": -8.0, "to": 9.0},
                    {"parameter": "ParamBrowRAngle", "channel": "rotate", "from": 14.0, "to": -15.0},
                ],
            },
            {
                "id": "brow_left",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": 64,
                "height": 24,
                "transform": {"x": eye_l_x, "y": brow_iki_y},
                "order": 8,
                "texture": {"index": 11, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamBrowLY", "channel": "translateY", "from": -8.0, "to": 9.0},
                    {"parameter": "ParamBrowLAngle", "channel": "rotate", "from": -14.0, "to": 15.0},
                ],
            },
            # 9. Three mouth layers at EXACT lip coords (never on the nose!)
            {
                "id": "mouth_neutral",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": mouth_w,
                "height": mouth_h,
                "transform": {"x": mouth_iki_x, "y": mouth_iki_y},
                "order": 8,
                "texture": {"index": 12, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamMouthOpenY", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamMouthForm", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamMouthForm", "channel": "scaleX", "from": -0.15, "to": 0.08},
                ],
            },
            {
                "id": "mouth_sad",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": mouth_w,
                "height": mouth_h,
                "transform": {"x": mouth_iki_x, "y": mouth_iki_y},
                "order": 8,
                "texture": {"index": 14, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamMouthOpenY", "channel": "opacity", "from": 1.0, "to": 0.0},
                    {"parameter": "ParamMouthForm", "channel": "opacity", "from": 1.0, "to": 0.0},
                ],
            },
            {
                "id": "mouth_open",
                "deformer": "def_head_warp",
                "color": [1, 1, 1, 1],
                "width": mouth_w,
                "height": mouth_h,
                "transform": {"x": mouth_iki_x, "y": mouth_iki_y},
                "order": 8,
                "texture": {"index": 13, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "mesh": small_mesh,
                "bindings": [
                    {"parameter": "ParamMouthOpenY", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamMouthOpenY", "channel": "scaleY", "from": -0.68, "to": 0.05},
                    {"parameter": "ParamMouthForm", "channel": "scaleX", "from": -0.32, "to": 0.15},
                ],
            },
            # 10. Anime emotion FX
            {
                "id": "accent_heart",
                "deformer": "def_head",
                "color": [1, 1, 1, 1],
                "width": 54,
                "height": 48,
                "transform": {"x": 168, "y": round(eye_iki_y + 72, 2)},
                "order": 9,
                "texture": {"index": 16, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "bindings": [
                    {"parameter": "ParamHeart", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamBreath", "channel": "translateY", "from": 0.0, "to": 9.0},
                ],
            },
            {
                "id": "accent_sweat",
                "deformer": "def_head",
                "color": [1, 1, 1, 1],
                "width": 34,
                "height": 48,
                "transform": {"x": 140, "y": round(eye_iki_y + 38, 2)},
                "order": 9,
                "texture": {"index": 17, "uv": {"x": 0, "y": 0, "width": 1, "height": 1}},
                "bindings": [
                    {"parameter": "ParamSweat", "channel": "opacity", "from": 0.0, "to": 1.0},
                    {"parameter": "ParamBreath", "channel": "translateY", "from": 0.0, "to": -6.0},
                ],
            },
        ],
        "physics": [
            {
                "id": "hair_sway",
                "inputs": [
                    {"parameter": "ParamAngleZ", "weight": 0.75, "mode": "lag"},
                    {"parameter": "ParamAngleX", "weight": 0.35, "mode": "lag"},
                    {"parameter": "ParamAmbientSway", "weight": 0.55, "mode": "follow"},
                ],
                "output": {"parameter": "ParamHairFront", "scale": 8.0},
                "mass": 1.0,
                "stiffness": 22.0,
                "damping": 3.8,
            },
            {
                "id": "braid_sway",
                "inputs": [
                    {"parameter": "ParamAngleZ", "weight": 0.85, "mode": "lag"},
                    {"parameter": "ParamBodyAngleZ", "weight": 0.5, "mode": "lag"},
                    {"parameter": "ParamAmbientSway", "weight": 0.65, "mode": "follow"},
                ],
                "output": {"parameter": "ParamBraidSway", "scale": 9.0},
                "mass": 1.25,
                "stiffness": 16.0,
                "damping": 3.2,
            },
        ],
        "expressions": build_expressions(),
        "motions": build_motions(),
    }


def render_preview_sheet(
    layers: dict[str, Image.Image],
    lm: dict[str, int],
    out_path: Path,
) -> None:
    """Render a 5-expression visual verification strip (face crop) to inspect pixel alignment."""
    cx, eye_dx = lm["cx"], lm["eye_dx"]
    eye_y, brow_y, cheek_y, mouth_y = lm["eye_y"], lm["brow_y"], lm["cheek_y"], lm["mouth_y"]

    def paste_centered(base: Image.Image, patch: Image.Image, px: int, py: int, opacity: float = 1.0) -> None:
        if opacity <= 0.01:
            return
        im = patch.copy()
        if opacity < 0.99:
            a = im.getchannel("A").point(lambda v: int(v * opacity))
            im.putalpha(a)
        base.alpha_composite(im, (px - im.width // 2, py - im.height // 2))

    presets = [
        ("neutral", dict(eye_r=1, eye_l=1, smile_e=0, gaze_x=0, mouth="neutral", blush=0.1, brow_dy=0)),
        ("smile+gaze", dict(eye_r=1, eye_l=1, smile_e=0, gaze_x=6, mouth="open", blush=0.4, brow_dy=-2)),
        ("wink+blush", dict(eye_r=1, eye_l=0, smile_e=1, gaze_x=0, mouth="open", blush=0.7, brow_dy=-2)),
        ("laugh ^^", dict(eye_r=0, eye_l=0, smile_e=1, gaze_x=0, mouth="open", blush=0.6, brow_dy=-4)),
        ("angry/pout", dict(eye_r=1, eye_l=1, smile_e=0, gaze_x=-4, mouth="sad", blush=0.4, brow_dy=5)),
    ]

    crop_box = (210, 140, 558, min(CANVAS_H, max(490, lm["neck_y"] + 24)))
    cw, ch = crop_box[2] - crop_box[0], crop_box[3] - crop_box[1]
    sheet = Image.new("RGBA", (cw * len(presets), ch + 28), (245, 243, 248, 255))
    sdraw = ImageDraw.Draw(sheet)

    for idx, (label, cfg) in enumerate(presets):
        frame = Image.new("RGBA", (CANVAS_W, CANVAS_H), (245, 243, 248, 255))
        frame.alpha_composite(layers["body.png"])
        frame.alpha_composite(layers["head_base.png"])
        paste_centered(frame, layers["blush.png"], cx, cheek_y, cfg["blush"])

        for side, ex, open_val in (("right", cx - eye_dx, cfg["eye_r"]), ("left", cx + eye_dx, cfg["eye_l"])):
            if open_val > 0.5:
                paste_centered(frame, layers[f"sclera_{side}.png"], ex, eye_y, 1.0)
                paste_centered(frame, layers[f"iris_{side}.png"], ex + cfg["gaze_x"], eye_y, 1.0)
                paste_centered(frame, layers[f"lash_{side}.png"], ex, eye_y, 1.0)
            else:
                lid = layers["eyelid_smile.png"] if cfg["smile_e"] else layers["eyelid_closed.png"]
                paste_centered(frame, lid, ex, eye_y, 1.0)

        paste_centered(frame, layers["brow_right.png"], cx - eye_dx, brow_y + cfg["brow_dy"], 1.0)
        paste_centered(frame, layers["brow_left.png"], cx + eye_dx, brow_y + cfg["brow_dy"], 1.0)
        paste_centered(frame, layers[f"mouth_{cfg['mouth']}.png"], cx, mouth_y, 1.0)

        cropped = frame.crop(crop_box)
        sheet.paste(cropped, (idx * cw, 0))
        sdraw.text((idx * cw + 12, ch + 6), label, fill=(40, 30, 50, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate a 2.5D animated .iki anime character from a single portrait.")
    parser.add_argument("--input", required=True, help="Path to source anime portrait (PNG/JPG/WEBP)")
    parser.add_argument("--name", required=True, help="Character display name")
    parser.add_argument("--out-dir", required=True, help="Directory to save runtime character assets")
    parser.add_argument("--iki-out", default="", help="Path to write standalone embedded .iki JSON")
    parser.add_argument("--preview-out", default="", help="Optional path to render expression verification strip")
    parser.add_argument(
        "--texture-format",
        choices=("webp", "png"),
        default="webp",
        help="Embedded texture format inside .iki (default: webp with alpha, ~5x smaller than png)",
    )
    parser.add_argument(
        "--save-debug-layers",
        action="store_true",
        help="Also save individual sliced layer PNGs and portrait_rgba.png into --out-dir for debugging",
    )
    parser.add_argument(
        "--write-manifest",
        action="store_true",
        help="Also write character.json into --out-dir so Vite auto-discovers this character folder",
    )
    parser.add_argument("--character-id", default="", help="Stable character id (default: <slug>-default)")
    parser.add_argument("--age", type=int, default=22, help="Character age for character.json")
    parser.add_argument("--voice", choices=("chiara", "lorenzo"), default="chiara")
    parser.add_argument("--order", type=int, default=10, help="Sort order in the character grid")
    parser.add_argument("--tagline-it", default="", help="Short Italian tagline for preview card")
    parser.add_argument("--tagline-en", default="", help="Short English tagline for preview card")
    parser.add_argument("--tagline-ja", default="", help="Short Japanese tagline for preview card")
    parser.add_argument(
        "--prompt",
        default="",
        help="Optional custom systemPrompt for character.json (preserve it when regenerating!)",
    )
    parser.add_argument("--neck-y", type=int, default=0)
    parser.add_argument("--eye-y", type=int, default=0)
    parser.add_argument("--eye-dx", type=int, default=0)
    parser.add_argument("--brow-y", type=int, default=0)
    parser.add_argument("--mouth-y", type=int, default=0)
    parser.add_argument("--eye-w", type=int, default=0, help="Eye patch width (0 = auto-scale from eye_dx)")
    parser.add_argument("--eye-h", type=int, default=0, help="Eye patch height (0 = auto-scale from eye_dx)")
    parser.add_argument("--mouth-w", type=int, default=0, help="Mouth patch width (0 = auto-scale from eye_dx)")
    parser.add_argument("--mouth-h", type=int, default=0, help="Mouth patch height (0 = auto-scale from eye_dx)")
    parser.add_argument(
        "--clear-hair-pockets",
        action="store_true",
        help="Also clear enclosed background pockets trapped between side hair and shoulders",
    )
    parser.add_argument("--rig-version", default="python-25d-anime-v5")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    raw = Image.open(args.input)
    rgba = remove_background_floodfill(raw, clear_hair_pockets=args.clear_hair_pockets)
    canvas = fit_to_canvas(rgba, CANVAS_W, CANVAS_H)
    # Compact WebP static portrait used as instant zero-WebGL stand-in & selfie fallback
    canvas.save(out_dir / "portrait_rgba.webp", format="WEBP", quality=92, method=6)
    if args.save_debug_layers:
        canvas.save(out_dir / "portrait_rgba.png")

    lm = detect_face_landmarks(canvas)
    if args.neck_y:
        lm["neck_y"] = args.neck_y
    if args.eye_y:
        lm["eye_y"] = args.eye_y
    if args.eye_dx:
        lm["eye_dx"] = args.eye_dx
    if args.brow_y:
        lm["brow_y"] = args.brow_y
    if args.mouth_y:
        lm["mouth_y"] = args.mouth_y
        lm["cheek_y"] = lm["eye_y"] + int(round((lm["mouth_y"] - lm["eye_y"]) * 0.48))

    head_img, body_img = slice_head_and_body(canvas, neck_y=lm["neck_y"])
    head_arr = np.array(head_img, dtype=np.float32)

    cx, eye_dx = lm["cx"], lm["eye_dx"]
    eye_y, brow_y, mouth_y = lm["eye_y"], lm["brow_y"], lm["mouth_y"]

    # Auto-scale eye/mouth patch sizes for larger heads (eye_dx > 58) while keeping
    # the canonical 76x44 / 68x40 sizes for standard portraits (e.g. Luna at eye_dx=55).
    face_scale = max(1.0, eye_dx / 55.0) if eye_dx > 58 else 1.0
    def _even(val: float) -> int:
        return int(round(val / 2.0)) * 2
    eye_w = args.eye_w if args.eye_w > 0 else _even(76 * face_scale)
    eye_h = args.eye_h if args.eye_h > 0 else (_even(48 * face_scale) if face_scale > 1.0 else 44)
    mouth_w = args.mouth_w if args.mouth_w > 0 else _even(68 * face_scale)
    mouth_h = args.mouth_h if args.mouth_h > 0 else _even(40 * face_scale)

    skin_rgb = sample_skin_at(canvas, cx, eye_y + 20)
    mouth_neutral = extract_mouth_neutral_and_inpaint(head_arr, cx, mouth_y, pw=mouth_w, ph=mouth_h)
    brow_right = extract_brow_and_inpaint(head_arr, cx - eye_dx, brow_y)
    brow_left = extract_brow_and_inpaint(head_arr, cx + eye_dx, brow_y)
    sclera_right, iris_right, lash_right, eyelid_closed, eyelid_smile = extract_eye_components(
        head_arr, cx - eye_dx, eye_y, skin_rgb, pw=eye_w, ph=eye_h
    )
    sclera_left, iris_left, lash_left, _, _ = extract_eye_components(
        head_arr, cx + eye_dx, eye_y, skin_rgb, pw=eye_w, ph=eye_h
    )

    head_base = Image.fromarray(np.clip(head_arr, 0, 255).astype(np.uint8), mode="RGBA")
    mouth_open = make_open_mouth_anime(w=mouth_w, h=mouth_h)
    mouth_sad = make_sad_pout_mouth_anime(w=mouth_w, h=mouth_h)
    blush = make_blush_anime()
    fx_heart = make_heart_fx()
    fx_sweat = make_sweat_fx()

    ordered_layers: list[tuple[str, Image.Image]] = [
        ("body.png", body_img),
        ("head_base.png", head_base),
        ("sclera_right.png", sclera_right),
        ("sclera_left.png", sclera_left),
        ("iris_right.png", iris_right),
        ("iris_left.png", iris_left),
        ("lash_right.png", lash_right),
        ("lash_left.png", lash_left),
        ("eyelid_closed.png", eyelid_closed),
        ("eyelid_smile.png", eyelid_smile),
        ("brow_right.png", brow_right),
        ("brow_left.png", brow_left),
        ("mouth_neutral.png", mouth_neutral),
        ("mouth_open.png", mouth_open),
        ("mouth_sad.png", mouth_sad),
        ("blush.png", blush),
        ("fx_heart.png", fx_heart),
        ("fx_sweat.png", fx_sweat),
    ]

    layers_map: dict[str, Image.Image] = {}
    for fname, im in ordered_layers:
        if args.save_debug_layers:
            im.save(out_dir / fname)
        layers_map[fname] = im

    # Large full-canvas layers use high-quality WebP (92) for ~5x size reduction;
    # tiny crisp facial lineart patches use lossless WebP so lashes/brows/mouth stay pixel-exact.
    large_layers = {"body.png", "head_base.png"}
    tex_sources = [
        img_to_data_uri(
            im,
            fmt=args.texture_format,
            lossless=(fname not in large_layers),
            quality=92,
        )
        for fname, im in ordered_layers
    ]
    iki_model = build_iki_model(
        args.name,
        tex_sources,
        lm,
        eye_w=eye_w,
        eye_h=eye_h,
        mouth_w=mouth_w,
        mouth_h=mouth_h,
        rig_version=args.rig_version,
    )

    if args.iki_out:
        iki_path = Path(args.iki_out)
        iki_path.parent.mkdir(parents=True, exist_ok=True)
        iki_path.write_text(json.dumps(iki_model, separators=(",", ":")), encoding="utf-8")

    manifest_out: str | None = None
    if args.write_manifest:
        # Vite's roster plugin derives the public URL from the FOLDER name, so the folder
        # itself must already be a URL-safe lowercase slug (silently accepting "My Hero"
        # would produce a broken `/characters/My Hero/...` model URL).
        slug = out_dir.name
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", slug):
            parser.error(
                "--out-dir folder must be a lowercase slug matching [a-z0-9][a-z0-9_-]* "
                "(e.g. public/characters/my-character)"
            )
        char_id = args.character_id.strip() or f"{slug}-default"
        model_file = Path(args.iki_out).name if args.iki_out else f"{slug}.iki"

        manifest_path = out_dir / "character.json"
        if manifest_path.exists():
            print(
                "Warning: character.json already exists and will be overwritten — "
                "custom systemPrompt/taglines are lost unless passed again as CLI flags.",
                file=sys.stderr,
            )

        manifest: dict[str, Any] = {
            "id": char_id,
            "slug": slug,
            "name": args.name,
            "age": args.age,
            "order": args.order,
            "tagline": {
                "it": args.tagline_it.strip() or f"Compagno virtuale ({args.name})",
                "en": args.tagline_en.strip() or f"Virtual companion ({args.name})",
                "ja": args.tagline_ja.strip() or f"バーチャルコンパニオン（{args.name}）",
            },
            "voice": args.voice,
            "speed": 1.0,
            "pitch": 1.0,
            "rigVersion": args.rig_version,
            "modelFile": model_file,
            "portraitFile": "portrait_rgba.webp",
        }
        if args.prompt.strip():
            manifest["systemPrompt"] = args.prompt.strip()
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        manifest_out = str(manifest_path)

    if args.preview_out:
        render_preview_sheet(layers_map, lm, Path(args.preview_out))

    iki_size_kb = (
        round(Path(args.iki_out).stat().st_size / 1024.0, 1)
        if args.iki_out and Path(args.iki_out).exists()
        else None
    )
    portrait_kb = round((out_dir / "portrait_rgba.webp").stat().st_size / 1024.0, 1)
    print(
        json.dumps(
            {
                "landmarks": lm,
                "skinRgb": skin_rgb,
                "textureFormat": args.texture_format,
                "ikiOut": args.iki_out or None,
                "ikiSizeKb": iki_size_kb,
                "portraitWebpKb": portrait_kb,
                "manifestOut": manifest_out,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
