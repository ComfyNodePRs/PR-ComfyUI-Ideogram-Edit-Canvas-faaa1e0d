"""
Deterministic caption builder: editor state + reference images  ->  ready-to-use Ideogram
image-to-image instruction caption. No LLM. The action picks the tag, the box supplies the location.

Box coords are [y1, x1, y2, x2] normalised 0..1000 inside the box's reference image.
"""
import json
import math
from fractions import Fraction

import numpy as np
from PIL import Image

# ---------------------------------------------------------------------------
# Allowed vocabularies (from image_to_image_v1 spec)
# ---------------------------------------------------------------------------
CHANGE_TYPES = [
    "object_reference:object_modify", "object_reference:object_move", "object_add", "object_remove",
    "character_reference:character_modify", "character_reference:character_move", "character_add", "character_remove",
    "text_reference:text_modify", "text_reference:text_move", "text_add", "text_remove",
    "style_reference", "perspective_shift", "spot_change", "background_variation", "color_palette",
    "layout_reference", "background_removal", "ui_change", "inpainting", "upscale",
    "resolution_changes", "aspect_ratio_changes", "general_edits",
]
SAME_TYPES = ["object_reference:object_same", "character_reference:character_same", "text_reference:text_same",
              "background_reference", "layout_reference", "style_reference"]
STYLE_CHANGE_TYPES = ["style_reference", "style_transfer", "color_palette"]
STYLE_SAME_TYPES = ["style_reference", "color_palette"]
LISTS = {
    "content_change_instructions": CHANGE_TYPES,
    "content_that_stay_the_same": SAME_TYPES,
    "style_change_instructions": STYLE_CHANGE_TYPES,
    "style_that_stay_the_same": STYLE_SAME_TYPES,
}

# ---------------------------------------------------------------------------
# Preset words (keys shared with the JS editor)
# ---------------------------------------------------------------------------
CAMERA = {
    "front": "a straight-on front view", "three_quarter_left": "a three-quarter view from the viewer's left",
    "three_quarter_right": "a three-quarter view from the viewer's right", "side": "a side profile view",
    "top_down": "a top-down bird's-eye view", "low_angle": "a low-angle view looking up",
    "high_angle": "a high-angle view looking down", "zoom_in": "a tighter framing closer to the main subject",
    "zoom_out": "a wider framing that shows more of the surroundings",
}
PALETTE = {
    "pastel": "a soft pastel palette", "monochrome": "a black-and-white monochrome palette",
    "sepia": "a sepia-toned palette", "teal_orange": "a teal-and-orange palette",
    "muted": "a muted desaturated palette", "neon": "a saturated neon magenta-and-cyan palette",
}
SHAPE = {
    "1:1": "a square crop", "4:5": "a slightly taller vertical format", "2:3": "a taller vertical format",
    "9:16": "a tall phone-wallpaper format", "3:2": "a moderately wide horizontal layout",
    "16:9": "a wide horizontal layout", "21:9": "an extra-wide cinematic layout", "3:1": "a very wide banner layout",
}
FILL = {"transparent": "a transparent background", "white": "a pure white background", "black": "a solid black background"}

_NAMED = {
    "black": (0, 0, 0), "white": (255, 255, 255), "mid grey": (128, 128, 128), "light grey": (200, 200, 200),
    "dark grey": (64, 64, 64), "charcoal": (54, 69, 79), "red": (220, 38, 38), "dark red": (127, 29, 29),
    "pink": (236, 72, 153), "light pink": (249, 168, 212), "orange": (249, 115, 22), "amber": (245, 158, 11),
    "yellow": (234, 179, 8), "lime green": (132, 204, 22), "green": (34, 197, 94), "emerald green": (16, 185, 129),
    "forest green": (22, 101, 52), "teal": (20, 184, 166), "cyan": (6, 182, 212), "sky blue": (56, 189, 248),
    "blue": (59, 130, 246), "navy blue": (30, 58, 138), "indigo": (99, 102, 241), "violet": (139, 92, 246),
    "purple": (147, 51, 234), "magenta": (217, 70, 239), "dark brown": (75, 45, 25), "brown": (120, 72, 36),
    "tan": (210, 180, 140), "beige": (235, 225, 200), "cream": (255, 248, 220), "gold": (212, 175, 55),
    "silver": (192, 192, 192), "olive green": (128, 128, 0), "burgundy": (128, 0, 32),
    "platinum blonde": (229, 222, 205), "honey blonde": (222, 184, 135), "taupe": (150, 135, 120),
}
PERSON_WORDS = ("person", "man", "woman", "girl", "boy", "child", "kid", "baby", "lady", "guy", "people",
                "character", "model", "player", "dog", "cat")
CHAR_PART_WORDS = ("hair", "face", "eyes", "eye", "mouth", "lips", "hand", "hands", "arm", "arms", "leg", "legs",
                   "shirt", "t-shirt", "top", "dress", "skirt", "jacket", "pants", "jeans", "outfit", "shoes",
                   "head", "body", "beard", "nose", "skin", "glasses", "hat")


def color_name(hex_or_rgb):
    if isinstance(hex_or_rgb, str):
        h = hex_or_rgb.strip().lstrip("#")
        rgb = tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    else:
        rgb = tuple(int(v) for v in hex_or_rgb)
    return min(_NAMED.items(), key=lambda kv: sum((a - b) ** 2 for a, b in zip(kv[1], rgb)))[0]


def norm_hex(s):
    s = (s or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    try:
        int(s, 16)
    except ValueError:
        return ""
    return "#" + s.upper() if len(s) == 6 else ""


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------
def _c(b):
    return ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0)


def _area(b):
    return max(1.0, (b[2] - b[0]) * (b[3] - b[1]))


def where(b):
    y, x = _c(b)
    row = "top" if y < 333 else ("bottom" if y > 666 else "center")
    col = "left" if x < 333 else ("right" if x > 666 else "center")
    if row == col == "center":
        return "center"
    return f"center-{col}" if row == "center" else f"{row}-{col}"


def at(b):
    w = where(b)
    return "in the center" if w == "center" else f"in the {w}"


def size_rel(b):
    f = _area(b) / 1e6
    return ("small, about " if f < 0.06 else "medium-sized, about " if f < 0.25 else "large, about ") + \
        f"{max(1, round(f * 100))}% of the frame"


def ratio_str(w, h):
    w, h = int(w), int(h)
    g = math.gcd(w, h) or 1
    w, h = w // g, h // g
    if w > 6 * h:
        return "6:1"
    if h > 6 * w:
        return "1:6"
    return f"{w}:{h}"


def nice_ratio(w, h):
    f = Fraction(w / h).limit_denominator(16)
    return ratio_str(f.numerator, f.denominator)


def parse_ratio(s):
    try:
        a, b = str(s).split(":")
        a, b = int(a), int(b)
        return ratio_str(a, b) if a > 0 and b > 0 else None
    except Exception:
        return None


def sample_color(img, b, mask=None):
    """Median colour inside the mask if given, else of the central half of the box (PIL image)."""
    if img is None:
        return None
    if mask is not None:
        m = np.asarray(Image.fromarray(mask.astype(np.uint8) * 255).resize(img.size, Image.NEAREST)) > 127
        px = np.asarray(img.convert("RGB"))[m]
        if len(px):
            return color_name(np.median(px, axis=0))
    W, H = img.size
    y1, x1, y2, x2 = b
    cy, cx = (y1 + y2) / 2, (x1 + x2) / 2
    hh, hw = (y2 - y1) / 4, (x2 - x1) / 4
    box = (int((cx - hw) / 1000 * W), int((cy - hh) / 1000 * H), int((cx + hw) / 1000 * W) + 1, int((cy + hh) / 1000 * H) + 1)
    a = np.asarray(img.crop(box).convert("RGB")).reshape(-1, 3)
    if not len(a):
        return None
    return color_name(np.median(a, axis=0))


def times(s):
    if abs(s - 1.5) < 0.08:
        return "one and a half times its current size"
    if abs(s - 2) < 0.1:
        return "twice its current size"
    if abs(s - 0.5) < 0.05:
        return "half its current size"
    return f"{s:.1f} times its current size"


# ---------------------------------------------------------------------------
# Subject phrases (spec: attach the image number at every mention of a carried-over subject)
# ---------------------------------------------------------------------------
def guess_kind(label):
    l = (label or "").lower().strip()
    if not l:
        return "object"
    words = l.replace(",", " ").split()
    if any(w in PERSON_WORDS or w in CHAR_PART_WORDS for w in words):
        return "character"
    return "object"


def subject(b):
    kind, label, img = b["kind"], (b.get("label") or "").strip(), b["image"]
    if kind == "text":
        return f"the text \"{label}\" from image {img}" if label else f"the text element from image {img}"
    if kind == "character":
        if not label:
            return f"the person from image {img}"
        if any(w in PERSON_WORDS for w in label.lower().split()):
            return f"the {label} from image {img}"
        return f"the {label} of the person from image {img}"
    if kind == "ui":
        return f"the {label or 'interface element'} from image {img}"
    return f"the {label or 'selected object'} from image {img}"


def short(b):
    label = (b.get("label") or "").strip()
    if b["kind"] == "text":
        return f"the \"{label}\" text" if label else "the text"
    return f"the {label}" if label else ("the person" if b["kind"] == "character" else "the selected object")


def ref(kind, sub):
    k = "object" if kind == "ui" else kind
    return f"{k}_reference:{k}_{sub}"


def plain(kind, sub):
    return f"{'object' if kind == 'ui' else kind}_{sub}"


def _sentence(s):
    s = s.strip()
    return s if not s or s[-1] in ".!?\"" else s + "."


# ---------------------------------------------------------------------------
# Main builder
# ---------------------------------------------------------------------------
MOVE_EPS = 20
SCALE_EPS = 0.08


def build(state, images, masks=None):
    """state: editor dict. images: PIL refs in order. masks: {image_no: [candidate,...]} from masks.candidates()."""
    masks = masks or {}
    n = max(1, len(images))
    boxes = state.get("boxes") or []
    sc = state.get("scene") or {}
    manual = state.get("manual") or []

    cc, same, sch, ssame = [], [], [], []
    hli, warn = [], []
    scene_img = int(sc.get("canvas_image") or 1)
    if scene_img > n:
        scene_img = 1
    canvas = parse_ratio(f"{images[scene_img - 1].width}:{images[scene_img - 1].height}") if images else "1:1"
    background_changed = False
    style_changed = False
    preserved_subjects = []

    def E(t, desc, img_no=None, src=None, dst=None):
        """Entry with exact boxes: bbox = where it ends up in the result, reference_bbox_N = where it is in image N."""
        e = {"type": t}
        if dst is not None:
            e["bbox"] = _ibox(dst)
        if src is not None and img_no:
            e[f"reference_bbox_{img_no}"] = _ibox(src)
        e["desc"] = desc
        return e

    for i, raw in enumerate(boxes, 1):
        b = dict(raw)
        b["image"] = int(b.get("image") or 1)
        if b["image"] > n:
            warn.append(f"box {i}: image {b['image']} is not connected — skipped")
            continue
        if (b.get("kind") or "auto") == "auto":
            b["kind"] = guess_kind(b.get("label"))
        o = b.get("orig") or b.get("cur")
        c = b.get("cur") or o
        if not o:
            continue
        img_no = b["image"]
        img = images[img_no - 1] if images else None
        cand = None
        mref = b.get("mask")
        if isinstance(mref, dict):
            lst = masks.get(int(mref.get("image") or img_no)) or []
            k = int(mref.get("idx", -1))
            if 0 <= k < len(lst):
                cand = lst[k]
                if not (b.get("label") or "").strip() and cand.get("label"):
                    b["label"] = cand["label"]
                    if (raw.get("kind") or "auto") == "auto":
                        b["kind"] = guess_kind(b["label"])
            else:
                warn.append(f"box {i}: its mask is no longer in the mask input — using the box only")
        # target bbox only makes sense when the box lives on the scene image
        dst = c if img_no == scene_img else None
        S, s = subject(b), short(b)
        note = (b.get("note") or "").strip()
        new_text = (b.get("new_text") or "").strip()

        # ---------------- ADD ------------------------------------------------
        if b.get("mode") == "add":
            kind = b["kind"] if b["kind"] in ("object", "character", "text") else "object"
            if kind == "text":
                if not new_text:
                    warn.append(f"box {i}: Add Text has no text — skipped")
                    continue
                look = f", {note.rstrip('.')}" if note else ""
                d = f"Add the text \"{new_text}\" to image {img_no}{look}."
                hli.append(f"the text \"{new_text}\" added")
            else:
                what = note or (b.get("label") or "").strip()
                if not what:
                    warn.append(f"box {i}: Add has no description — skipped")
                    continue
                d = f"Add {_a(what)} to image {img_no}."
                hli.append(f"{_a(b.get('label') or what)} added")
            cc.append(E(plain(kind, "add"), d, dst=c))
            continue

        # ---------------- REMOVE (trash) ---------------------------------------
        if b.get("remove"):
            if n == 1:
                cc.append(E(plain(b["kind"], "remove"),
                            f"Remove {S} and fill that area with a continuation of the surrounding background.", img_no, o))
            else:
                cc.append(E("spot_change",
                            f"Replace {S} with a continuation of the surrounding background of image {img_no}.", img_no, o, dst))
            hli.append(f"{s} removed")
            continue

        # ---------------- CUTOUT ------------------------------------------------
        cut = b.get("cutout") or ""
        fill = FILL.get(b.get("fill") or "white", FILL["white"])
        if cut == "remove_bg":
            cc.append(E("background_removal", f"Remove the background of image {img_no} around {S} and place {s} on {fill}.",
                        img_no, o, dst))
            hli.append(f"{s} isolated on {fill}")
            background_changed = True
        elif cut == "extract":
            W, H = (img.size if img else (1000, 1000))
            bw, bh = (c[3] - c[1]) / 1000 * W, (c[2] - c[0]) / 1000 * H
            canvas = nice_ratio(max(bw, 1), max(bh, 1))
            cc.append(E("background_removal", f"Extract {S} as a standalone cutout on {fill}, centered and filling most of the frame.",
                        img_no, o))
            hli.append(f"{s} extracted as a standalone cutout on {fill}")
            background_changed = True

        # ---------------- MOVE (placement) --------------------------------------
        oy, ox = _c(o)
        cy, cx = _c(c)
        moved = math.hypot(oy - cy, ox - cx) > MOVE_EPS
        scale = math.sqrt(_area(c) / _area(o))
        resized = abs(scale - 1) > SCALE_EPS
        if moved and cut != "extract":
            # placement entry keeps the original size, so position and scale stay separate edits
            placed = c
            if resized:
                h0, w0 = o[2] - o[0], o[3] - o[1]
                y1 = min(max(cy - h0 / 2, 0), max(0, 1000 - h0))   # slide inside the frame, keep the size
                x1 = min(max(cx - w0 / 2, 0), max(0, 1000 - w0))
                placed = [y1, x1, y1 + h0, x1 + w0]
            cc.append(E(ref(b["kind"], "move"),
                        f"Move {S} to its new position, and fill its former spot with a continuation of the surrounding background.",
                        img_no, o, placed if dst is not None else None))
            hli.append(f"{s} moved")

        # ---------------- RESIZE (scale) ---------------------------------------
        if resized and cut != "extract":
            cc.append(E(ref(b["kind"], "modify"),
                        f"{'Enlarge' if scale > 1 else 'Shrink'} {S} to {times(scale)}, keeping its proportions.", img_no, o, dst))
            hli.append(f"{s} {'enlarged' if scale > 1 else 'shrunk'}")

        # ---------------- COLOR -------------------------------------------------
        hx = norm_hex(b.get("color"))
        if hx:
            target = f"{color_name(hx)} ({hx})"
            before = sample_color(img, o, cand["mask"] if cand else None) or "its current colour"
            cc.append(E(ref(b["kind"], "modify"), f"Recolour {S} to {target}.", img_no, o, dst))
            sch.append(E("color_palette", f"Shift {S} from {before} to {target}.", img_no, o, dst))
            hli.append(f"{s} recoloured {color_name(hx)}")

        # ---------------- DESCRIBE EDIT ----------------------------------------
        if note or new_text:
            scope = b.get("scope") or ""
            if b["kind"] == "ui":
                t = "ui_change"
            elif scope in ("spot_change", "inpainting"):
                t = scope
            else:
                t = ref(b["kind"], "modify")
            parts = []
            if new_text:
                parts.append(f"Change the wording of {S} to \"{new_text}\".")
            if note:
                parts.append(f"Change {S}: {_sentence(note)}")
            if t == "inpainting":
                parts.append("Keep every pixel outside that region identical.")
            cc.append(E(t, " ".join(parts), img_no, o, dst))
            hli.append(f"{s} edited")

        if not any([b.get("remove"), cut, hx, note, new_text, moved, resized]):
            preserved_subjects.append((b, S, o))

    # ---------------- SCENE CONTROLS ---------------------------------------------
    bg = sc.get("background") or ""
    if bg == "remove":
        fill = FILL.get(sc.get("bg_fill") or "white", FILL["white"])
        cc.append({"type": "background_removal",
                   "desc": f"Remove the entire background of image {scene_img} and place the main subject on {fill}, keeping its position."})
        hli.append(f"the background removed onto {fill}")
        background_changed = True
    elif bg == "replace":
        scene_txt = (sc.get("bg_text") or "").strip()
        src = int(sc.get("bg_from") or 0)
        if src and src <= n:
            cc.append({"type": "background_variation",
                       "desc": f"Replace the background of image {scene_img} with the background from image {src}, keeping the foreground subject unchanged."})
            hli.append(f"the background from image {src}")
            background_changed = True
        elif scene_txt:
            cc.append({"type": "background_variation",
                       "desc": f"Replace the background of image {scene_img} with {scene_txt.rstrip('.')}, keeping the foreground subject unchanged."})
            hli.append("a new background")
            background_changed = True
        else:
            warn.append("Replace background chosen without a description or source image — skipped")

    if sc.get("camera") in CAMERA:
        cc.append({"type": "perspective_shift", "desc": f"Show the same scene of image {scene_img} from {CAMERA[sc['camera']]}."})
        hli.append(f"seen from {CAMERA[sc['camera']]}")

    pal = sc.get("palette") or ""
    pal_hex = norm_hex(sc.get("palette_color"))
    if pal in PALETTE or pal_hex:
        words = PALETTE.get(pal, "a palette")
        if pal_hex:
            words += f" built around {color_name(pal_hex)} ({pal_hex})"
        cc.append({"type": "color_palette", "desc": f"Apply {words} to the whole of image {scene_img}."})
        sch.append({"type": "color_palette", "desc": f"Shift the colours of image {scene_img} from their current palette to {words}."})
        hli.append(f"{words}")
        style_changed = True

    sf = int(sc.get("style_from") or 0)
    if sf and sf <= n and sf != scene_img:
        cc.append({"type": "style_reference", "desc": f"Render the content of image {scene_img} in the art style of image {sf}."})
        sch.append({"type": "style_reference", "desc": f"Change the rendering style of image {scene_img} to the style of image {sf}."})
        hli.append(f"rendered in the style of image {sf}")
        style_changed = True

    lf = int(sc.get("layout_from") or 0)
    if lf and lf <= n and lf != scene_img:
        cc.append({"type": "layout_reference", "desc": f"Arrange the content of image {scene_img} with the spatial layout of image {lf}."})
        hli.append(f"arranged with the layout of image {lf}")

    shp = parse_ratio(sc.get("shape") or "")
    if shp and shp != canvas:
        cc.append({"type": "aspect_ratio_changes",
                   "desc": f"Reformat image {scene_img} to {SHAPE.get(sc.get('shape'), 'a new canvas shape')}, extending the scene at the edges where needed."})
        hli.append(f"reformatted to {SHAPE.get(sc.get('shape'), 'a new shape')}")
        canvas = shp

    if sc.get("upscale"):
        cc.append({"type": "upscale", "desc": f"Upscale image {scene_img} with sharper detail and cleaner edges."})
        hli.append("upscaled")
    if sc.get("resolution"):
        cc.append({"type": "resolution_changes", "desc": f"Lower the resolution of image {scene_img} so fine detail turns visibly coarse."})
        hli.append("at a lower resolution")

    free = (sc.get("freeform") or "").strip()
    if free:
        cc.append({"type": "general_edits", "desc": _sentence(free)})
        hli.append("further edits")

    # ---------------- MANUAL CAPTION ROWS ----------------------------------------
    targets = {"content_change_instructions": cc, "content_that_stay_the_same": same,
               "style_change_instructions": sch, "style_that_stay_the_same": ssame}
    for r in manual:
        lst, t, d = r.get("list"), r.get("type"), (r.get("desc") or "").strip()
        if lst in LISTS and t in LISTS[lst] and d:
            targets[lst].append({"type": t, "desc": _sentence(d)})
            if lst == "content_change_instructions" and t in ("background_variation", "background_removal"):
                background_changed = True
            if lst == "style_change_instructions":
                style_changed = True

    # ---------------- AUTO-PRESERVE ----------------------------------------------
    if sc.get("auto_preserve", True):
        for b, S, o in preserved_subjects:
            same.append(E(ref(b["kind"], "same"), f"Keep {S} exactly as it is.", b["image"], o))
        if not background_changed:
            same.append({"type": "background_reference",
                         "desc": f"Keep the background and every element of image {scene_img} outside the edited areas unchanged."})
        if not style_changed:
            ssame.append({"type": "style_reference",
                          "desc": f"Keep the rendering style, lighting and colour grading of image {scene_img}."})

    # ---------------- TARGET BOXES vs CANVAS --------------------------------------
    scene_ratio = parse_ratio(f"{images[scene_img - 1].width}:{images[scene_img - 1].height}") if images else canvas
    if canvas != scene_ratio:
        # the result has a different shape (Extract or Canvas shape), so result-space boxes would land wrong
        for e in cc + same + sch + ssame:
            e.pop("bbox", None)

    # ---------------- HIGH-LEVEL INSTRUCTION -------------------------------------
    hli = _merge_clauses(hli)
    hli_txt = (sc.get("hli") or "").strip()
    if not hli_txt:
        if hli:
            body = hli[0] if len(hli) == 1 else ", ".join(hli[:-1]) + " and " + hli[-1]
            hli_txt = f"Image {scene_img} with {body}"
        else:
            hli_txt = f"Image {scene_img} unchanged"

    if any(" or " in f" {x['desc']} " for x in cc + same + sch + ssame) or " or " in f" {hli_txt} ":
        warn.append("a description contains the word 'or' — the spec treats that as hedging")

    out = {"target_canvas": {"aspect_ratio": canvas},
           "instruction_caption": {
               "high_level_instruction": hli_txt,
               "content_change_instructions": cc,
               "content_that_stay_the_same": same,
               "style_change_instructions": sch,
               "style_that_stay_the_same": ssame}}
    summary = [f"{e['type']}" for e in cc] + [f"style: {e['type']}" for e in sch]
    return out, summary, warn


def _ibox(b):
    return [int(round(min(1000, max(0, v)))) for v in b]


_NUM = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine"}


def _merge_clauses(clauses):
    """'the selected object recoloured X' twice -> 'two selected objects recoloured X'."""
    out, counts = [], {}
    for c in clauses:
        counts[c] = counts.get(c, 0) + 1
    for c in clauses:
        if c in counts:
            k = counts.pop(c)
            if k > 1 and c.startswith("the "):
                head, _, rest = c[4:].partition(" ")
                noun = c[4:].split(" recoloured")[0].split(" moved")[0].split(" removed")[0].split(" edited")[0] \
                    .split(" enlarged")[0].split(" shrunk")[0].split(" isolated")[0]
                tail = c[4 + len(noun):]
                c = f"{_NUM.get(k, k)} {noun}s{tail}" if not noun.endswith("s") else f"{_NUM.get(k, k)} {noun}{tail}"
            elif k > 1:
                c = f"{c} ({_NUM.get(k, k)} times)"
            out.append(c)
    return out


def _a(phrase):
    p = phrase.strip().rstrip(".")
    low = p.lower()
    if low.startswith(("a ", "an ", "the ", "two ", "three ", "some ")) or low[:1].isdigit():
        return p
    return ("an " if low[:1] in "aeiou" else "a ") + p


def to_json(caption):
    return json.dumps(caption, ensure_ascii=False, separators=(",", ":"))
