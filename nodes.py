"""
Ideogram Edit Canvas — Nano-Banana-style box editor that emits a ready-to-use Ideogram
image-to-image instruction caption. Deterministic: no LLM. It writes the prompt; it never edits pixels.
"""
import json
import os
import uuid

import numpy as np
from PIL import Image

from . import caption, masks as maskmod

try:
    import folder_paths
except Exception:  # offline tests
    folder_paths = None


def tensor_to_pils(t):
    if t is None:
        return []
    arr = t.cpu().numpy() if hasattr(t, "cpu") else np.asarray(t)
    if arr.ndim == 3:
        arr = arr[None]
    return [Image.fromarray(np.clip(f * 255, 0, 255).astype(np.uint8)[..., :3]).convert("RGB") for f in arr]


def _preview(img):
    if folder_paths is None:
        return None
    p = img.copy()
    p.thumbnail((1280, 1280))
    name = f"ideogram_ref_{uuid.uuid4().hex[:12]}.png"
    p.save(os.path.join(folder_paths.get_temp_directory(), name))
    return {"filename": name, "subfolder": "", "type": "temp", "width": img.width, "height": img.height}


class IdeogramEditCanvas:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "image_1": ("IMAGE",),
                "editor_state": ("STRING", {"default": "{}", "multiline": False}),
            },
            "optional": {
                "image_2": ("IMAGE",), "image_3": ("IMAGE",), "image_4": ("IMAGE",),
                "mask_1": ("MASK", {"tooltip": "Optional masks for image 1 (SAM 3 or any segmenter). A batch = several candidates."}),
                "mask_2": ("MASK",), "mask_3": ("MASK",), "mask_4": ("MASK",),
                "split_mask_regions": ("BOOLEAN", {"default": True, "tooltip": "Split each mask into separate connected regions, so one combined mask still gives one candidate per subject."}),
                "mask_labels": ("STRING", {"default": "", "multiline": False, "tooltip": "Optional names for the masks in batch order, comma-separated (e.g. the SAM 3 text prompts): hair, phone, ring light"}),
            },
        }

    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("prompt", "tags")
    FUNCTION = "build"
    OUTPUT_NODE = True
    CATEGORY = "Ideogram"

    def build(self, image_1, editor_state, image_2=None, image_3=None, image_4=None,
              mask_1=None, mask_2=None, mask_3=None, mask_4=None, split_mask_regions=True, mask_labels=""):
        imgs, first_of = [], []
        for t in (image_1, image_2, image_3, image_4):
            first_of.append(len(imgs) + 1 if t is not None else None)
            imgs.extend(tensor_to_pils(t))
        try:
            state = json.loads(editor_state or "{}") or {}
        except json.JSONDecodeError:
            state = {}

        labels = maskmod.parse_labels(mask_labels)
        cand_map, mask_ui, mwarn = {}, [], []
        for slot, m in enumerate((mask_1, mask_2, mask_3, mask_4)):
            img_no = first_of[slot]
            if m is None or img_no is None:
                continue
            cands, w = maskmod.candidates(m, split_mask_regions, labels if slot == 0 else [])
            if w:
                mwarn.append(f"mask_{slot + 1}: {w}")
            cand_map[img_no] = cands
            ui = _mask_preview(cands, imgs[img_no - 1], img_no)
            if ui:
                mask_ui.append(ui)

        cap, summary, warn = caption.build(state, imgs, cand_map)
        warn = mwarn + warn
        if not state:
            warn.append("No editor data received. If you drew or moved boxes, the browser is running an old copy "
                        "of the editor script: restart ComfyUI and hard-refresh (Ctrl+Shift+R).")
        prompt = caption.to_json(cap)
        tags = "\n".join(summary + [f"WARNING: {w}" for w in warn]) or "(no edits)"
        previews = [p for p in map(_preview, imgs) if p]
        return {"ui": {"ideogram_refs": previews, "ideogram_masks": mask_ui,
                       "ideogram_prompt": [prompt], "ideogram_warn": warn},
                "result": (prompt, tags)}


def _mask_preview(cands, img, img_no):
    if folder_paths is None or not cands:
        return None
    p = img.copy()
    p.thumbnail((1280, 1280))
    name = f"ideogram_masks_{uuid.uuid4().hex[:12]}.png"
    maskmod.label_map(cands, p.size).save(os.path.join(folder_paths.get_temp_directory(), name))
    return {"image": img_no, "filename": name, "subfolder": "", "type": "temp",
            "cands": [{"bbox": c["bbox"], "frac": round(c["frac"], 4), "label": c["label"]} for c in cands]}


NODE_CLASS_MAPPINGS = {"IdeogramEditCanvas": IdeogramEditCanvas}
NODE_DISPLAY_NAME_MAPPINGS = {"IdeogramEditCanvas": "Ideogram Edit Canvas"}
