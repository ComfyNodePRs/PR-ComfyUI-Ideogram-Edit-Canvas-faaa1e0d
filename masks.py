"""
Mask candidates from any segmentation node (SAM 3, SAM 2, GroundingDINO+SAM, YOLO-seg, BiRefNet…).

Accepts a ComfyUI MASK ([B,H,W] or [H,W]). Each batch entry is a candidate; with split=True each entry is
additionally split into connected regions, so a single combined mask with several subjects also works.
"""
import numpy as np
from PIL import Image

MIN_FRAC = 0.002   # ignore specks smaller than 0.2% of the frame
MAX_CANDS = 64


def _components(binm):
    try:
        import cv2
        n, lab = cv2.connectedComponents(binm.astype(np.uint8), connectivity=8)
        return [lab == i for i in range(1, n)], None
    except Exception:
        pass
    try:
        from scipy import ndimage
        lab, n = ndimage.label(binm, structure=np.ones((3, 3)))
        return [lab == i for i in range(1, n + 1)], None
    except Exception:
        return [binm], "split_mask_regions needs opencv-python or scipy; masks were used unsplit"


def candidates(mask, split=True, labels=None):
    """Returns (cands, warning). cand = {bbox:[y1,x1,y2,x2] 0..1000, frac, label, mask: bool HxW}"""
    if mask is None:
        return [], None
    arr = mask.cpu().numpy() if hasattr(mask, "cpu") else np.asarray(mask)
    if arr.ndim == 2:
        arr = arr[None]
    if arr.ndim == 4:  # [B,H,W,1] from some nodes
        arr = arr[..., 0]
    labels = labels or []
    out, warn = [], None
    for bi, m in enumerate(arr):
        binm = m > 0.5
        if not binm.any():
            continue
        parts = [binm]
        if split:
            parts, w = _components(binm)
            warn = warn or w
        H, W = binm.shape
        lab = labels[bi] if bi < len(labels) else ""
        for p in parts:
            frac = float(p.mean())
            if frac < MIN_FRAC:
                continue
            ys, xs = np.nonzero(p)
            out.append({
                "bbox": [round(ys.min() / H * 1000), round(xs.min() / W * 1000),
                         round((ys.max() + 1) / H * 1000), round((xs.max() + 1) / W * 1000)],
                "frac": frac, "label": lab, "mask": p,
            })
            if len(out) >= MAX_CANDS:
                return out, (warn or f"more than {MAX_CANDS} mask regions — extra ones ignored")
    return out, warn


def label_map(cands, size):
    """Grayscale PNG-able image: pixel value = candidate index + 1 (0 = none). Big ones first so small ones stay clickable."""
    W, H = size
    lm = np.zeros((H, W), np.uint8)
    for i in sorted(range(len(cands)), key=lambda k: -cands[k]["frac"]):
        m = Image.fromarray(cands[i]["mask"].astype(np.uint8) * 255).resize((W, H), Image.NEAREST)
        lm[np.asarray(m) > 127] = i + 1
    return Image.fromarray(lm, "L")


def parse_labels(s):
    s = (s or "").strip()
    if not s:
        return []
    parts = s.split("\n") if "\n" in s else s.split(",")
    return [p.strip() for p in parts]
