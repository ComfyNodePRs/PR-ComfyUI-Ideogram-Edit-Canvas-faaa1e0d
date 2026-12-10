# Ideogram Edit Canvas for ComfyUI

*Unofficial community node — not affiliated with Ideogram.*

A box editor in the style of Nano Banana that outputs a **ready-to-use Ideogram image-to-image instruction caption** (`target_canvas` +
`instruction_caption` JSON). No LLM is involved: the action you take picks the tag, and the box supplies the location.

## Install
**ComfyUI-Manager:** search for "Ideogram Edit Canvas" and install.

**Manual:**
```bash
cd ComfyUI/custom_nodes
git clone https://github.com/Moses2917/ComfyUI-Ideogram-Edit-Canvas
```
Restart ComfyUI and hard-refresh the browser (Ctrl+Shift+R). No extra packages are needed. Mask splitting uses opencv or scipy if one of them is installed.

`Load Image → Ideogram Edit Canvas → prompt (STRING) → your Ideogram text encoder`

The image appears as soon as a Load Image node is connected (press ↻ if it doesn't). Other image sources need one queue run first.

## Editor
* **⬚ Select**: draw a box to select a subject. Drag it to move the subject, or drag a corner to resize it. Doing both gives two separate entries.
* **＋ Add**: draw the destination, then describe what goes there. For Text, the words are quoted exactly.
* Tools on the selected box:
  * ✏️ **Describe edit**: your text applied to the subject. Optional *Edit type*: Modify / Small localized change / Only inside this box.
  * ✂️ **Cutout**: **Remove background** (the subject stays in place) or **Extract** (the subject alone, centered, and the canvas takes the box's shape). Fill: White / Transparent / Black.
  * 🎨 **Color**: swatch, picker, hex or eyedropper.
  * 🗑 **Trash**: queues removal in one click.
* **↶ Undo** (or Ctrl+Z) restores the previous edit. **Del** discards the selected box.
* **Kind** chip: Auto (guessed from the name: "hair", "shirt", "woman" → Character) / Object / Character / Text / UI.

## Masks (optional): SAM 3 or any segmenter
Connect a `MASK` to `mask_1` (for image 1, and likewise `mask_2…4`). Anything that outputs a ComfyUI MASK works: SAM 3, SAM 2, GroundingDINO+SAM, YOLO-seg, BiRefNet and so on.
* A **batch** of masks gives one candidate per mask. With `split_mask_regions` on (the default), a **single combined mask** is also split into one candidate per separate region. Specks under 0.2% of the frame are ignored. Splitting uses opencv or scipy, whichever is installed.
* `mask_labels` (optional, comma-separated, in batch order) names the candidates, for example the SAM 3 text prompts: `hair, phone, ring light`. Names also set the kind automatically.
* **Queue once** so the candidates appear as coloured overlays. **Hover** to highlight one, and **click** to select it. It then becomes a normal box: drag to move, use the corners to resize, and Describe edit, Cutout, Color and Trash all work. The subject's cut-out shape moves with the box, and a dark silhouette marks where it was.
* **Use all** turns every candidate into a box. **◩ Masks** toggles the overlay. Drawing boxes by hand still works as before.
* With a mask, the "from" colour of a recolour is sampled from the mask's own pixels instead of the box centre, which is more accurate.
* If the masks change between runs (different count or order), boxes that point to a mask that no longer exists fall back to their box, with a warning.

## Boxes in the prompt
Every entry made from a box carries exact coordinates (`[y1,x1,y2,x2]`, 0–1000) instead of words like "bottom-right":
* `reference_bbox_N`: where the subject is in reference image N.
* `bbox`: where it ends up in the result (moves, resizes, recolours, edits, adds).
* Move + resize gives two entries: the move keeps the original size at the new spot, and the resize carries the final box.
* When the output shape changes (Extract, or Canvas shape), `bbox` is left out because result coordinates would no longer line up. `reference_bbox_N` stays.

## Action → tag
| Editor action | Object | Character | Text |
|---|---|---|---|
| Drag a selection | `object_reference:object_move` | `character_reference:character_move` | `text_reference:text_move` |
| Resize, Describe edit, Color | `object_reference:object_modify` | `character_reference:character_modify` | `text_reference:text_modify` |
| Add + draw + describe | `object_add` | `character_add` | `text_add` |
| Trash (1 reference) | `object_remove` | `character_remove` | `text_remove` |

| Named control | Tag |
|---|---|
| Trash with 2+ references | `spot_change` (the spec bans `_remove` with multiple references) |
| Cutout, or Scene → Background: Remove | `background_removal` |
| Scene → Background: Replace (text or image N) | `background_variation` |
| Scene → Canvas shape / Upscale / Lower resolution | `aspect_ratio_changes` / `upscale` / `resolution_changes` |
| Scene → Camera angle | `perspective_shift` |
| Scene → Palette / Style from / Layout from | `color_palette` / `style_reference` / `layout_reference` |
| Describe edit → Small localized change / Only inside this box | `spot_change` / `inpainting` |
| Describe edit on a UI-kind box | `ui_change` |
| Scene → Other edit (free text) | `general_edits` |
| Color | also adds a `color_palette` style entry going *from* the colour sampled inside the box *to* your colour |

**Manual caption entries**: add any row by picking its list (Content change / Content stays / Style change / Style stays) and type from dropdowns.
Only the types allowed for that list are offered.

"Stays the same" entries (background, style, and boxes you selected without editing) are filled in automatically. You can switch that off in Scene edits.

## Limits (no LLM means no vision)
Descriptions use your box names and the box positions. They can't describe a subject's material or appearance unless you type it.
Name your boxes ("hair", "ring light"), or pass `mask_labels`, for clearer prompts. The colour sampled for a recolour comes from the centre of the box, so a loose box can pick up background colour.
