// Ideogram Edit Canvas v4 — Nano-Banana-style editor. Each action picks its Ideogram tag; the box supplies the location.
// The Python side (caption.py) turns this state into the final instruction caption. No LLM involved.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE = "IdeogramEditCanvas";
const SWATCHES = ["#000000", "#FFFFFF", "#9CA3AF", "#DC2626", "#F97316", "#EAB308", "#10B981",
  "#14B8A6", "#3B82F6", "#1E3A8A", "#8B5CF6", "#EC4899", "#78350F", "#E5DECD"];
const KINDS = { auto: "Auto", object: "Object", character: "Character", text: "Text", ui: "UI" };
const FILLS = { white: "White", transparent: "Transparent", black: "Black" };
const SCOPES = { "": "Modify the subject", spot_change: "Small localized change", inpainting: "Only inside this box" };
const CAMERA = { "": "—", front: "Front", three_quarter_left: "¾ left", three_quarter_right: "¾ right", side: "Side", top_down: "Top-down", low_angle: "Low angle", high_angle: "High angle", zoom_in: "Zoom in", zoom_out: "Zoom out" };
const PALETTE = { "": "—", pastel: "Pastel", monochrome: "Monochrome", sepia: "Sepia", teal_orange: "Teal & orange", muted: "Muted", neon: "Neon", custom: "Custom colour" };
const SHAPE = { "": "Keep", "1:1": "Square 1:1", "4:5": "Portrait 4:5", "2:3": "Portrait 2:3", "9:16": "Phone 9:16", "3:2": "Landscape 3:2", "16:9": "Wide 16:9", "21:9": "Cinema 21:9", "3:1": "Banner 3:1" };
const LISTS = {
  content_change_instructions: ["object_reference:object_modify", "object_reference:object_move", "object_add", "object_remove",
    "character_reference:character_modify", "character_reference:character_move", "character_add", "character_remove",
    "text_reference:text_modify", "text_reference:text_move", "text_add", "text_remove",
    "style_reference", "perspective_shift", "spot_change", "background_variation", "color_palette", "layout_reference",
    "background_removal", "ui_change", "inpainting", "upscale", "resolution_changes", "aspect_ratio_changes", "general_edits"],
  content_that_stay_the_same: ["object_reference:object_same", "character_reference:character_same", "text_reference:text_same",
    "background_reference", "layout_reference", "style_reference"],
  style_change_instructions: ["style_reference", "style_transfer", "color_palette"],
  style_that_stay_the_same: ["style_reference", "color_palette"],
};
const LIST_NAMES = { content_change_instructions: "Content change", content_that_stay_the_same: "Content stays", style_change_instructions: "Style change", style_that_stay_the_same: "Style stays" };

const MASK_COLORS = ["#22d3ee", "#a78bfa", "#f472b6", "#facc15", "#34d399", "#fb923c", "#60a5fa", "#f87171", "#4ade80", "#e879f9", "#2dd4bf", "#fde047"];
function tint(src, color) {
  src._tints = src._tints || {};
  if (src._tints[color]) return src._tints[color];
  const c = document.createElement("canvas"); c.width = src.width; c.height = src.height;
  const x = c.getContext("2d"); x.drawImage(src, 0, 0); x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  return (src._tints[color] = c);
}

const CSS = `
.ig{font:12px/1.35 system-ui,sans-serif;color:#e5e7eb;display:flex;flex-direction:column;gap:6px;width:100%;box-sizing:border-box}
.ig-row{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.ig-btn{background:#2a2a2e;border:1px solid #3f3f46;color:#e5e7eb;border-radius:10px;padding:5px 9px;cursor:pointer;font-size:12px}
.ig-btn:hover{background:#35353b}.ig-btn.on{background:#f4f4f5;color:#111;border-color:#f4f4f5}
.ig-btn:disabled{opacity:.4;cursor:default}
.ig-tool{flex:1;min-width:58px;font-size:13px;padding:9px 6px;border-radius:16px;background:#26262a;border:1px solid #3a3a40;color:#e5e7eb;cursor:pointer}
.ig-tool.on{background:#f4f4f5;color:#111}.ig-tool.del.on{background:#dc2626;color:#fff;border-color:#dc2626}
.ig-chip{background:#1f1f23;border:1px solid #3f3f46;border-radius:999px;padding:3px 9px;cursor:pointer;font-size:11px;color:#d4d4d8}
.ig-chip.on{background:#10b981;border-color:#10b981;color:#06110d}
.ig-panel{background:#1b1b1f;border:1px solid #303036;border-radius:16px;padding:9px;display:flex;flex-direction:column;gap:7px}
.ig-canvas{border-radius:12px;background:#0b0b0d;touch-action:none;outline:none;cursor:crosshair;display:block;margin:0 auto}
.ig-in{background:#0f0f12;border:1px solid #3f3f46;border-radius:9px;color:#e5e7eb;padding:5px 7px;font-size:12px}
.ig-ta{width:100%;min-height:46px;resize:vertical;box-sizing:border-box}
.ig-sel{background:#0f0f12;border:1px solid #3f3f46;border-radius:8px;color:#e5e7eb;padding:3px;font-size:12px;max-width:260px}
.ig-mono{font:11px ui-monospace,monospace;color:#a7f3d0;white-space:pre-wrap;background:#0f1412;border-radius:9px;padding:6px;word-break:break-word}
.ig-muted{color:#9ca3af;font-size:11px}
.ig-sw{width:20px;height:20px;border-radius:6px;border:1px solid #52525b;cursor:pointer}
details.ig-panel>summary{cursor:pointer;color:#e5e7eb;font-weight:600}
.ig-lbl{display:flex;gap:5px;align-items:center;color:#9ca3af;font-size:11px}
`;
function injectCss() { if (!document.getElementById("ig-css")) document.head.append(Object.assign(document.createElement("style"), { id: "ig-css", textContent: CSS })); }
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.style.cssText = v; else if (k === "value") e.value = v; else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const select = (opts, val, on, attrs = {}) => {
  const s = el("select", { class: "ig-sel", onchange: (e) => on(e.target.value), ...attrs });
  for (const [k, v] of Object.entries(opts)) { const o = el("option", { value: k }, v); if (String(k) === String(val ?? "")) o.selected = true; s.append(o); }
  return s;
};

// ---------- live tag preview (mirror of caption.py; Python is authoritative) ----------
const ctr = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const area = (b) => Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
const PERSON = /\b(person|man|woman|girl|boy|child|kid|baby|lady|guy|people|character|model|player|dog|cat|hair|face|eyes?|mouth|lips|hands?|arms?|legs?|shirt|t-shirt|top|dress|skirt|jacket|pants|jeans|outfit|shoes|head|body|beard|nose|skin|glasses|hat)\b/i;
const kindOf = (b) => (b.kind && b.kind !== "auto") ? b.kind : (PERSON.test(b.label || "") ? "character" : "object");
const k0 = (k) => (k === "ui" ? "object" : k);
function tagsFor(b, n) {
  const k = kindOf(b), t = [];
  if (b.mode === "add") return [`${k0(k === "ui" ? "object" : k)}_add`];
  if (b.remove) return [n > 1 ? "spot_change" : `${k0(k)}_remove`];
  if (b.cutout) t.push("background_removal");
  const [oy, ox] = ctr(b.orig), [cy, cx] = ctr(b.cur), s = Math.sqrt(area(b.cur) / area(b.orig));
  if (b.cutout !== "extract") {
    if (Math.hypot(oy - cy, ox - cx) > 20) t.push(`${k0(k)}_reference:${k0(k)}_move`);
    if (Math.abs(s - 1) > 0.08) t.push(`${k0(k)}_reference:${k0(k)}_modify (scale)`);
  }
  if (b.color) t.push(`${k0(k)}_reference:${k0(k)}_modify (colour)`, "style: color_palette");
  if (b.note || b.new_text) t.push(k === "ui" ? "ui_change" : b.scope || `${k0(k)}_reference:${k0(k)}_modify`);
  return t.length ? t : ["selected — no edit yet"];
}

// ======================================================================================
class Editor {
  constructor(node) {
    this.node = node;
    this.refs = []; this.cur = 0;
    this.state = { version: 3, boxes: [], scene: { auto_preserve: true }, manual: [] };
    this.sel = null; this.panel = null; this.mode = "select"; this.drag = null;
    this.history = []; this.nextId = 1;
    this.masks = {}; this.showMasks = true; this.hover = -1;
    this.dataWidget = node.widgets?.find((w) => w.name === "editor_state");
    this.hideDataWidget();
    this.build();
    if (!this.dataWidget) {
      this.root.prepend(el("div", { style: "background:#7f1d1d;color:#fff;padding:8px;border-radius:10px" },
        "Editor can't find the 'editor_state' input, so edits will NOT reach the prompt. Restart ComfyUI and hard-refresh the browser (Ctrl+Shift+R)."));
    }
  }
  hideDataWidget() {
    const w = this.dataWidget; if (!w) return;
    w.hidden = true; w.type = "hidden"; w.computeSize = () => [0, -4];
    if (w.element) w.element.style.display = "none";
    w.options = { ...(w.options || {}), hidden: true };
  }

  // ---------- state / undo ----------
  get boxes() { return this.state.boxes; }
  snap() { this.history.push(JSON.stringify(this.state)); if (this.history.length > 100) this.history.shift(); this.undoBtn && (this.undoBtn.disabled = false); }
  undo() {
    const s = this.history.pop(); if (!s) return;
    this.state = JSON.parse(s);
    if (!this.boxes.find((b) => b.id === this.sel)) { this.sel = null; this.panel = null; }
    this.save(false); this.renderAll();
  }
  save() {
    if (this.dataWidget) this.dataWidget.value = JSON.stringify(this.state);
    this.renderTags();
  }
  load() {
    try {
      const d = JSON.parse(this.dataWidget?.value || "{}") || {};
      this.state = { version: 3, boxes: d.boxes || [], scene: d.scene || { auto_preserve: true }, manual: d.manual || [] };
    } catch { /* keep default */ }
    this.nextId = 1 + Math.max(0, ...this.boxes.map((b) => +String(b.id).replace(/\D/g, "") || 0));
    this.history = []; this.sel = null; this.renderAll();
  }
  selBox() { return this.boxes.find((b) => b.id === this.sel); }

  // ---------- DOM ----------
  build() {
    injectCss();
    const stop = (e) => e.stopPropagation();
    this.root = el("div", { class: "ig", onpointerdown: stop, onwheel: stop, onkeydown: stop, oncontextmenu: stop });
    this.top = el("div", { class: "ig-row" });
    this.canvas = el("canvas", { class: "ig-canvas", tabindex: "0" });
    this.hint = el("div", { class: "ig-muted" });
    this.tools = el("div", { class: "ig-row" });
    this.panelEl = el("div");
    this.sceneEl = el("details", { class: "ig-panel" });
    this.manualEl = el("details", { class: "ig-panel" });
    this.tagsEl = el("div", { class: "ig-mono" });
    this.outEl = el("div");
    this.root.append(this.top, this.canvas, this.hint, this.tools, this.panelEl, this.sceneEl, this.manualEl, this.tagsEl, this.outEl);
    this.ctx = this.canvas.getContext("2d");
    this.canvas.addEventListener("pointerdown", (e) => this.down(e));
    this.canvas.addEventListener("pointermove", (e) => this.move(e));
    this.canvas.addEventListener("pointerup", (e) => this.up(e));
    this.canvas.addEventListener("keydown", (e) => this.key(e));
    new ResizeObserver(() => this.layout()).observe(this.root);
    this.node.addDOMWidget("ideogram_editor", "ideogram_editor", this.root, { serialize: false, hideOnZoom: false, getMinHeight: () => this.root.scrollHeight + 8 });
    this.renderAll();
  }
  renderAll() { this.renderTop(); this.renderTools(); this.renderScene(); this.renderManual(); this.layout(); this.renderTags(); }

  renderTop() {
    this.top.replaceChildren();
    if (!this.refs.length) this.top.append(el("span", { class: "ig-muted" }, "Connect a Load Image node (or queue once) to see the image."));
    this.refs.forEach((r, i) => this.top.append(el("button", { class: "ig-btn" + (i === this.cur ? " on" : ""), onclick: () => { this.cur = i; this.sel = null; this.renderAll(); } }, `image ${i + 1}`)));
    const ms = this.masks[this.cur + 1];
    if (ms?.cands?.length) {
      const free = ms.cands.filter((_, k) => !this.boxForMask(this.cur + 1, k)).length;
      this.top.append(
        el("button", { class: "ig-btn" + (this.showMasks ? " on" : ""), title: "Show mask candidates. Click one to select it.", onclick: () => { this.showMasks = !this.showMasks; this.renderTop(); this.draw(); } }, `◩ Masks ${ms.cands.length}`),
        free ? el("button", { class: "ig-btn", title: "Turn every mask into a box", onclick: () => this.adoptAll() }, "Use all") : null);
    }
    this.top.append(
      el("button", { class: "ig-btn", title: "Reload previews from connected Load Image nodes", onclick: () => this.pullUpstream(true) }, "↻"),
      el("span", { style: "flex:1" }),
      el("button", { class: "ig-btn" + (this.mode === "select" ? " on" : ""), onclick: () => { this.mode = "select"; this.renderAll(); } }, "⬚ Select"),
      el("button", { class: "ig-btn" + (this.mode === "add" ? " on" : ""), title: "Draw where something new should go", onclick: () => { this.mode = "add"; this.renderAll(); } }, "＋ Add"),
      this.undoBtn = el("button", { class: "ig-btn", disabled: !this.history.length, onclick: () => this.undo() }, "↶ Undo"),
      el("button", { class: "ig-btn", onclick: () => { this.snap(); this.state.boxes = []; this.sel = null; this.save(); this.renderAll(); } }, "Clear boxes"),
    );
    this.hint.textContent = this.mode === "add"
      ? "Add: draw the destination box, then describe what goes there."
      : (this.masks[this.cur + 1]?.cands?.length ? "Click a coloured mask to select it, or " : "") + "Draw a box to select a subject. Drag it to move it, drag a corner to resize it. Doing both produces separate move and resize instructions. Del removes the box.";
  }

  renderTools() {
    const b = this.selBox();
    this.tools.replaceChildren(); this.panelEl.replaceChildren();
    if (!b) return;
    const isAdd = b.mode === "add";
    const tool = (label, panel, on, extra = "") => el("button", { class: `ig-tool ${extra}` + (on ? " on" : ""), onclick: () => { this.panel = this.panel === panel ? null : panel; this.renderTools(); } }, label);
    if (isAdd) {
      this.tools.append(tool("✏️ Describe", "note", this.panel === "note"),
        el("button", { class: "ig-tool", onclick: () => this.discard(b) }, "🗑 Delete"));
      if (!this.panel) this.panel = "note";
    } else {
      this.tools.append(
        tool("✏️ Describe edit", "note", this.panel === "note" || !!b.note || !!b.new_text),
        tool("✂️ Cutout", "cut", this.panel === "cut" || !!b.cutout),
        tool("🎨 Color", "color", this.panel === "color" || !!b.color),
        el("button", { class: "ig-tool del" + (b.remove ? " on" : ""), title: "Remove this subject from the image", onclick: () => { this.snap(); b.remove = !b.remove; this.save(); this.renderTools(); this.draw(); } }, "🗑 Trash"),
      );
    }

    // kind + label (always available, optional)
    const k = kindOf(b);
    const meta = el("div", { class: "ig-row" },
      ...Object.entries(KINDS).filter(([key]) => !(isAdd && key === "ui")).map(([key, v]) => el("span", {
        class: "ig-chip" + ((b.kind || "auto") === key ? " on" : ""), title: key === "auto" ? `Detected: ${k}` : "",
        onclick: () => { this.snap(); b.kind = key; this.save(); this.renderTools(); },
      }, key === "auto" ? `Auto (${k})` : v)),
      isAdd ? null : el("input", { class: "ig-in", style: "flex:1;min-width:120px", placeholder: k === "text" ? "Current words (optional)" : "Name it (optional, e.g. hair)", value: b.label || "",
        onfocus: () => this.snap(), oninput: (e) => { b.label = e.target.value; this.save(); this.draw(); } }),
    );
    const P = el("div", { class: "ig-panel" }, meta);

    if (this.panel === "note") {
      if (isAdd) {
        if (k === "text") {
          P.append(el("input", { class: "ig-in", placeholder: "Exact text to add (quoted exactly)", value: b.new_text || "", onfocus: () => this.snap(), oninput: (e) => { b.new_text = e.target.value; this.save(); } }),
            el("input", { class: "ig-in", placeholder: "Appearance (optional, e.g. bold white sans-serif)", value: b.note || "", onfocus: () => this.snap(), oninput: (e) => { b.note = e.target.value; this.save(); } }));
        } else {
          P.append(el("textarea", { class: "ig-in ig-ta", placeholder: "What goes here? e.g. a terracotta pot with a small green fern", onfocus: () => this.snap(), oninput: (e) => { b.note = e.target.value; this.save(); } }, b.note || ""));
        }
      } else {
        P.append(el("textarea", { class: "ig-in ig-ta", placeholder: `Describe changes for ${b.label ? "the " + b.label : "the selection"}`, onfocus: () => this.snap(), oninput: (e) => { b.note = e.target.value; this.save(); } }, b.note || ""));
        if (k === "text") P.append(el("input", { class: "ig-in", placeholder: "New wording (optional, quoted exactly)", value: b.new_text || "", onfocus: () => this.snap(), oninput: (e) => { b.new_text = e.target.value; this.save(); } }));
        if (k !== "ui") P.append(el("label", { class: "ig-lbl" }, "Edit type", select(SCOPES, b.scope || "", (v) => { this.snap(); b.scope = v; this.save(); })));
      }
    } else if (this.panel === "cut") {
      const preset = (key, label, sub) => el("button", { class: "ig-btn" + (b.cutout === key ? " on" : ""), style: "width:100%;padding:10px", onclick: () => { this.snap(); b.cutout = b.cutout === key ? "" : key; this.save(); this.renderTools(); } },
        el("div", { style: "font-weight:600;font-size:13px" }, label), el("div", { class: "ig-muted" }, sub));
      P.append(preset("remove_bg", "Remove background", "Keep the subject in place, background removed"),
        preset("extract", "Extract", "Subject alone, centered; canvas takes the box's shape"),
        el("div", { class: "ig-row" }, el("span", { class: "ig-muted" }, "Fill"),
          ...Object.entries(FILLS).map(([key, v]) => el("span", { class: "ig-chip" + ((b.fill || "white") === key ? " on" : ""), onclick: () => { this.snap(); b.fill = key; this.save(); this.renderTools(); } }, v))));
    } else if (this.panel === "color") {
      P.append(this.colorPicker(b.color, (c) => { this.snap(); b.color = c; this.save(); this.draw(); }));
    }
    this.panelEl.append(P);
    this.fit();
  }

  colorPicker(value, onPick) {
    const hex = el("input", { class: "ig-in", style: "width:86px", value: value || "", placeholder: "#10B981",
      onchange: (e) => { let v = e.target.value.trim().replace(/^#?/, "#").toUpperCase(); if (/^#[0-9A-F]{6}$/.test(v)) { native.value = v; onPick(v); } } });
    const native = el("input", { type: "color", value: value || "#10B981", onchange: (e) => { hex.value = e.target.value.toUpperCase(); onPick(hex.value); } });
    const grid = el("div", { class: "ig-row" }, ...SWATCHES.map((c) => el("span", { class: "ig-sw", title: c, style: `background:${c};${value === c ? "outline:2px solid #10b981" : ""}`, onclick: () => { hex.value = c; native.value = c; onPick(c); } })));
    const row = el("div", { class: "ig-row" }, native, hex);
    if (window.EyeDropper) row.append(el("button", { class: "ig-btn", title: "Pick from screen", onclick: async () => { try { const r = await new window.EyeDropper().open(); hex.value = r.sRGBHex.toUpperCase(); native.value = r.sRGBHex; onPick(hex.value); } catch {} } }, "💧"));
    row.append(el("button", { class: "ig-btn", onclick: () => { hex.value = ""; onPick(""); } }, "No colour"));
    return el("div", { style: "display:flex;flex-direction:column;gap:6px" }, grid, row);
  }

  renderScene() {
    const s = this.state.scene, n = Math.max(1, this.refs.length);
    const imgs = { 0: "—" }; for (let i = 1; i <= n; i++) imgs[i] = `image ${i}`;
    const set = (key) => (v) => { this.snap(); s[key] = v; this.save(); this.renderScene(); };
    const count = ["background", "camera", "palette", "palette_color", "shape", "upscale", "resolution", "freeform"].filter((k) => s[k]).length
      + ["style_from", "layout_from"].filter((k) => +s[k]).length;
    const lbl = (t, ctl) => el("label", { class: "ig-lbl" }, t, ctl);
    const body = el("div", { style: "display:flex;flex-direction:column;gap:7px;margin-top:6px" },
      el("div", { class: "ig-row", style: "gap:10px" },
        n > 1 ? lbl("Result is set in", select(imgs, s.canvas_image || 0, set("canvas_image"))) : null,
        lbl("Background", select({ "": "—", remove: "Remove background", replace: "Replace background" }, s.background || "", set("background"))),
        s.background === "remove" ? lbl("fill", select(FILLS, s.bg_fill || "white", set("bg_fill"))) : null,
        lbl("Camera angle", select(CAMERA, s.camera || "", set("camera"))),
        lbl("Palette", select(PALETTE, s.palette || "", set("palette"))),
        n > 1 ? lbl("Style from", select(imgs, s.style_from || 0, set("style_from"))) : null,
        n > 1 ? lbl("Layout from", select(imgs, s.layout_from || 0, set("layout_from"))) : null,
        lbl("Canvas shape", select(SHAPE, s.shape || "", set("shape"))),
        el("label", { class: "ig-lbl" }, el("input", { type: "checkbox", checked: !!s.upscale, onchange: (e) => set("upscale")(e.target.checked) }), "Upscale"),
        el("label", { class: "ig-lbl" }, el("input", { type: "checkbox", checked: !!s.resolution, onchange: (e) => set("resolution")(e.target.checked) }), "Lower resolution"),
      ),
      s.background === "replace" ? el("div", { class: "ig-row" },
        el("input", { class: "ig-in", style: "flex:1", placeholder: "New background, e.g. a sandy beach at noon", value: s.bg_text || "", onfocus: () => this.snap(), oninput: (e) => { s.bg_text = e.target.value; this.save(); } }),
        n > 1 ? lbl("…or from", select(imgs, s.bg_from || 0, set("bg_from"))) : null) : null,
      (s.palette || s.palette_color) ? el("div", { class: "ig-row" }, el("span", { class: "ig-muted" }, "Palette colour (optional)"),
        this.colorPicker(s.palette_color, (c) => { this.snap(); s.palette_color = c; this.save(); })) : null,
      el("textarea", { class: "ig-in ig-ta", placeholder: "Other edit that fits none of the controls (general_edits, optional)", onfocus: () => this.snap(), oninput: (e) => { s.freeform = e.target.value; this.save(); } }, s.freeform || ""),
      el("input", { class: "ig-in", placeholder: "Override the one-sentence summary (optional)", value: s.hli || "", onfocus: () => this.snap(), oninput: (e) => { s.hli = e.target.value; this.save(); } }),
      el("label", { class: "ig-lbl" }, el("input", { type: "checkbox", checked: s.auto_preserve !== false, onchange: (e) => set("auto_preserve")(e.target.checked) }), "Auto-fill 'stays the same' entries"),
    );
    this.sceneEl.open = this.sceneEl.open || false;
    this.sceneEl.replaceChildren(el("summary", {}, `Scene edits${count ? ` (${count})` : ""}`), body);
    this.fit();
  }

  renderManual() {
    const rows = this.state.manual;
    const body = el("div", { style: "display:flex;flex-direction:column;gap:7px;margin-top:6px" });
    rows.forEach((r, i) => {
      const types = LISTS[r.list] || LISTS.content_change_instructions;
      if (!types.includes(r.type)) r.type = types[0];
      body.append(el("div", { class: "ig-panel" },
        el("div", { class: "ig-row" },
          select(LIST_NAMES, r.list, (v) => { this.snap(); r.list = v; r.type = LISTS[v][0]; this.save(); this.renderManual(); }),
          select(Object.fromEntries(types.map((t) => [t, t])), r.type, (v) => { this.snap(); r.type = v; this.save(); }),
          el("span", { style: "flex:1" }),
          el("button", { class: "ig-btn", onclick: () => { this.snap(); rows.splice(i, 1); this.save(); this.renderManual(); } }, "✕")),
        el("textarea", { class: "ig-in ig-ta", placeholder: "Description (active voice, name the image number)", onfocus: () => this.snap(), oninput: (e) => { r.desc = e.target.value; this.save(); } }, r.desc || "")));
    });
    body.append(el("button", { class: "ig-btn", onclick: () => { this.snap(); rows.push({ list: "content_change_instructions", type: "general_edits", desc: "" }); this.save(); this.manualEl.open = true; this.renderManual(); } }, "＋ Add caption entry"));
    this.manualEl.replaceChildren(el("summary", {}, `Manual caption entries${rows.length ? ` (${rows.length})` : ""}`), body);
    this.fit();
  }

  renderTags() {
    const n = Math.max(1, this.refs.length), s = this.state.scene;
    const lines = this.boxes.map((b, i) => `#${i + 1} ${b.mode === "add" ? "add" : "img" + b.image}${b.label ? " " + b.label : ""}: ${tagsFor(b, n).join(" · ")}`);
    const g = [];
    if (s.background === "remove") g.push("background_removal"); if (s.background === "replace") g.push("background_variation");
    if (s.camera) g.push("perspective_shift"); if (s.palette || s.palette_color) g.push("color_palette");
    if (+s.style_from) g.push("style_reference"); if (+s.layout_from) g.push("layout_reference");
    if (s.shape) g.push("aspect_ratio_changes"); if (s.upscale) g.push("upscale"); if (s.resolution) g.push("resolution_changes");
    if (s.freeform) g.push("general_edits");
    this.state.manual.forEach((r) => r.desc && g.push(`manual ${r.type}`));
    if (g.length) lines.push("scene: " + g.join(" · "));
    this.tagsEl.textContent = lines.length ? lines.join("\n") : "No edits yet.";
    this.fit();
  }

  showOutput(prompt, warn) {
    this.outEl.replaceChildren();
    if (!prompt) return;
    let pretty = prompt; try { pretty = JSON.stringify(JSON.parse(prompt), null, 1); } catch {}
    this.outEl.append(el("details", { class: "ig-panel" },
      el("summary", {}, "Last generated prompt"),
      (warn || []).length ? el("div", { class: "ig-muted", style: "color:#fbbf24" }, warn.join("\n")) : null,
      el("div", { class: "ig-mono", style: "max-height:260px;overflow:auto" }, pretty),
      el("button", { class: "ig-btn", onclick: () => navigator.clipboard?.writeText(prompt) }, "Copy")));
    this.fit();
  }

  fit() {
    requestAnimationFrame(() => {
      const h = this.node.computeSize?.()[1];
      if (h && h > this.node.size[1] + 2) this.node.setSize([this.node.size[0], h]);
      this.node.graph?.setDirtyCanvas(true, true);
    });
  }

  // ---------- images ----------
  setRefs(list) {
    this.refs = list.map((r) => { const img = new Image(); img.onload = () => this.layout(); img.src = r.url; return { ...r, img }; });
    if (this.cur >= this.refs.length) this.cur = 0;
    this.renderAll();
  }
  pullUpstream(force = false) {
    if (this.refs.length && !force) return;
    const list = [];
    for (let i = 1; i <= 4; i++) {
      const inp = this.node.inputs?.find((x) => x.name === `image_${i}`);
      if (!inp || inp.link == null) continue;
      const links = this.node.graph?.links;
      const link = links?.get ? links.get(inp.link) : links?.[inp.link];
      const src = link && this.node.graph.getNodeById(link.origin_id);
      const im = src?.imgs?.[0];
      if (im?.src) list.push({ url: im.src });
    }
    if (list.length) this.setRefs(list);
  }

  // ---------- masks ----------
  setMasks(list) {
    this.masks = {};
    for (const m of list || []) {
      const entry = { image: m.image, cands: m.cands, sprites: [] };
      this.masks[m.image] = entry;
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight, c = document.createElement("canvas"); c.width = w; c.height = h;
        const x = c.getContext("2d"); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, w, h).data, vals = new Uint8Array(w * h);
        for (let i = 0; i < vals.length; i++) vals[i] = d[i * 4];
        Object.assign(entry, { w, h, vals });
        entry.sprites = entry.cands.map((cd, k) => {
          const b = cd.bbox, x0 = Math.floor(b[1] / 1000 * w), y0 = Math.floor(b[0] / 1000 * h);
          const sw = Math.max(1, Math.ceil(b[3] / 1000 * w) - x0), sh = Math.max(1, Math.ceil(b[2] / 1000 * h) - y0);
          const sc = document.createElement("canvas"); sc.width = sw; sc.height = sh;
          const sx = sc.getContext("2d"), id = sx.createImageData(sw, sh);
          for (let yy = 0; yy < sh; yy++) for (let xx = 0; xx < sw; xx++) {
            const X = x0 + xx, Y = y0 + yy;
            if (X < w && Y < h && vals[Y * w + X] === k + 1) { const o = (yy * sw + xx) * 4; id.data[o] = id.data[o + 1] = id.data[o + 2] = id.data[o + 3] = 255; }
          }
          sx.putImageData(id, 0, 0);
          return sc;
        });
        this.draw();
      };
      img.src = api.apiURL(`/view?filename=${encodeURIComponent(m.filename)}&type=${m.type}&subfolder=${encodeURIComponent(m.subfolder || "")}&t=${Date.now()}`);
    }
    this.renderTop();
  }
  candAt(p) {
    const m = this.masks[this.cur + 1];
    if (!this.showMasks || !m?.vals) return -1;
    const x = Math.min(m.w - 1, Math.floor(p[1] / 1000 * m.w)), y = Math.min(m.h - 1, Math.floor(p[0] / 1000 * m.h));
    return m.vals[y * m.w + x] - 1;
  }
  boxForMask(img, k) { return this.boxes.find((b) => b.mask && b.mask.image === img && b.mask.idx === k); }
  adopt(k, select = true) {
    const img = this.cur + 1, cd = this.masks[img]?.cands?.[k];
    if (!cd) return null;
    let b = this.boxForMask(img, k);
    if (!b) {
      b = { id: `b${this.nextId++}`, image: img, kind: "auto", label: cd.label || "", orig: [...cd.bbox], cur: [...cd.bbox], mask: { image: img, idx: k } };
      this.boxes.push(b);
    }
    if (select) { this.sel = b.id; this.panel = null; }
    return b;
  }
  adoptAll() {
    const m = this.masks[this.cur + 1]; if (!m) return;
    this.snap(); m.cands.forEach((_, k) => this.adopt(k, false));
    this.save(); this.renderAll();
  }

  // ---------- geometry ----------
  layout() {
    const r = this.refs[this.cur];
    const avail = Math.max(220, this.root.clientWidth || 420);
    const ar = r?.img?.naturalWidth ? r.img.naturalHeight / r.img.naturalWidth : 0.6;
    let w = avail, h = Math.round(avail * ar);
    if (h > 720) { h = 720; w = Math.round(720 / ar); }
    const dpr = window.devicePixelRatio || 1;
    Object.assign(this.canvas.style, { width: w + "px", height: h + "px" });
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.draw(); this.fit();
  }
  norm(e) {
    const r = this.canvas.getBoundingClientRect();
    const cl = (v) => Math.min(1000, Math.max(0, v));
    return [cl((e.clientY - r.top) / r.height * 1000), cl((e.clientX - r.left) / r.width * 1000)];
  }
  px(b) { const W = this.canvas.width, H = this.canvas.height; return [b[1] / 1000 * W, b[0] / 1000 * H, (b[3] - b[1]) / 1000 * W, (b[2] - b[0]) / 1000 * H]; }
  visible() { return this.boxes.filter((b) => b.image === this.cur + 1); }
  handleAt(b, p) {
    const tol = 12 * (window.devicePixelRatio || 1), W = this.canvas.width, H = this.canvas.height, c = b.cur;
    for (const [k, y, x] of [["tl", c[0], c[1]], ["tr", c[0], c[3]], ["bl", c[2], c[1]], ["br", c[2], c[3]]])
      if (Math.abs(p[0] - y) / 1000 * H < tol && Math.abs(p[1] - x) / 1000 * W < tol) return k;
    return null;
  }
  inside(b, p) { const c = b.cur; return p[0] >= c[0] && p[0] <= c[2] && p[1] >= c[1] && p[1] <= c[3]; }

  // ---------- pointer ----------
  down(e) {
    e.stopPropagation(); e.preventDefault(); this.canvas.focus(); this.canvas.setPointerCapture(e.pointerId);
    const p = this.norm(e), s = this.selBox();
    if (s && s.image === this.cur + 1) { const h = this.handleAt(s, p); if (h) { this.snap(); this.drag = { m: "resize", h, b: s }; return; } }
    const hit = [...this.visible()].reverse().find((b) => this.inside(b, p));
    if (hit) { this.snap(); this.sel = hit.id; this.drag = { m: "move", b: hit, p0: p, from: [...hit.cur] }; this.renderTools(); this.draw(); return; }
    this.drag = { m: "draw", p0: p, r: [p[0], p[1], p[0], p[1]] };
  }
  move(e) {
    const d = this.drag;
    if (!d) {
      const k = this.candAt(this.norm(e));
      const h = k >= 0 && !this.boxForMask(this.cur + 1, k) ? k : -1;
      if (h !== this.hover) { this.hover = h; this.canvas.style.cursor = h >= 0 ? "pointer" : "crosshair"; this.draw(); }
      return;
    }
    e.stopPropagation();
    const p = this.norm(e);
    if (d.m === "draw") d.r = [Math.min(d.p0[0], p[0]), Math.min(d.p0[1], p[1]), Math.max(d.p0[0], p[0]), Math.max(d.p0[1], p[1])];
    else if (d.m === "move") {
      const f = d.from, dy = Math.max(-f[0], Math.min(1000 - f[2], p[0] - d.p0[0])), dx = Math.max(-f[1], Math.min(1000 - f[3], p[1] - d.p0[1]));
      d.b.cur = [f[0] + dy, f[1] + dx, f[2] + dy, f[3] + dx];
      if (d.b.mode === "add") d.b.orig = [...d.b.cur];
    } else {
      const c = [...d.b.cur];
      if (d.h[0] === "t") c[0] = Math.min(p[0], c[2] - 10); else c[2] = Math.max(p[0], c[0] + 10);
      if (d.h[1] === "l") c[1] = Math.min(p[1], c[3] - 10); else c[3] = Math.max(p[1], c[1] + 10);
      d.b.cur = c; if (d.b.mode === "add") d.b.orig = [...c];
    }
    this.draw();
  }
  up(e) {
    const d = this.drag; this.drag = null; if (!d) return; e.stopPropagation();
    if (d.m === "draw") {
      const r = d.r.map(Math.round);
      if (r[2] - r[0] < 12 || r[3] - r[1] < 12) {
        const k = this.mode === "select" ? this.candAt(d.p0) : -1;
        if (k >= 0) { this.snap(); this.adopt(k); this.hover = -1; this.save(); this.renderTop(); this.renderTools(); this.draw(); return; }
        this.sel = null; this.panel = null; this.renderTools(); this.draw(); return;
      }
      this.snap();
      const b = { id: `b${this.nextId++}`, image: this.cur + 1, kind: "auto", label: "", orig: r, cur: [...r] };
      if (this.mode === "add") { b.mode = "add"; this.panel = "note"; } else this.panel = null;
      this.boxes.push(b); this.sel = b.id;
      if (this.mode === "add") { this.mode = "select"; this.renderTop(); }
    } else {
      d.b.cur = d.b.cur.map(Math.round); d.b.orig = d.b.orig.map(Math.round);
      if (this.history.at(-1) === JSON.stringify(this.state)) this.history.pop();   // plain click: no undo step
    }
    this.save(); this.renderTools(); this.draw();
  }
  key(e) {
    e.stopPropagation();
    const b = this.selBox();
    if ((e.key === "Delete" || e.key === "Backspace") && b) { e.preventDefault(); this.discard(b); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); this.undo(); }
    else if (e.key === "Escape") { this.sel = null; this.panel = null; this.renderTools(); this.draw(); }
  }
  discard(b) { this.snap(); this.state.boxes = this.boxes.filter((x) => x !== b); this.sel = null; this.panel = null; this.save(); this.renderTools(); this.draw(); }

  // ---------- drawing ----------
  draw() {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height, dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, W, H);
    const r = this.refs[this.cur];
    if (r?.img?.complete && r.img.naturalWidth) ctx.drawImage(r.img, 0, 0, W, H);
    else { ctx.fillStyle = "#6b7280"; ctx.font = `${13 * dpr}px system-ui`; ctx.fillText("No image yet.", 12 * dpr, 24 * dpr); }
    const rr = (x, y, w, h, rad) => { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, rad) : ctx.rect(x, y, w, h); };
    const ms = this.masks[this.cur + 1];
    const spriteOf = (b) => b.mask && this.masks[b.mask.image]?.sprites?.[b.mask.idx];
    if (ms?.sprites?.length && this.showMasks) {
      ms.sprites.forEach((sp, k) => {
        if (this.boxForMask(this.cur + 1, k)) return;
        const [x, y, w, h] = this.px(ms.cands[k].bbox);
        ctx.save(); ctx.globalAlpha = k === this.hover ? 0.6 : 0.3; ctx.drawImage(tint(sp, MASK_COLORS[k % MASK_COLORS.length]), x, y, w, h); ctx.restore();
        if (k === this.hover) {
          ctx.save(); ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(x, y, w, h);
          const t = `${ms.cands[k].label || "mask " + (k + 1)} — click to select`;
          ctx.font = `600 ${11 * dpr}px system-ui`; const tw = ctx.measureText(t).width + 10 * dpr;
          ctx.fillStyle = "rgba(17,17,17,.85)"; ctx.fillRect(x, Math.max(0, y - 18 * dpr), tw, 16 * dpr);
          ctx.fillStyle = "#fff"; ctx.fillText(t, x + 5 * dpr, Math.max(0, y - 18 * dpr) + 12 * dpr); ctx.restore();
        }
      });
    }
    this.visible().forEach((b) => {
      const idx = this.boxes.indexOf(b) + 1, sel = b.id === this.sel, add = b.mode === "add";
      const changed = !add && b.orig.some((v, i) => Math.abs(v - b.cur[i]) > 2);
      if (changed) {
        const [x, y, w, h] = this.px(b.orig);
        ctx.save(); ctx.setLineDash([6 * dpr, 5 * dpr]); ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = 1.5 * dpr;
        const gs = spriteOf(b);
        if (gs) { ctx.globalAlpha = 0.55; ctx.drawImage(tint(gs, "#000000"), x, y, w, h); ctx.globalAlpha = 1; rr(x, y, w, h, 12 * dpr); ctx.stroke(); }
        else { rr(x, y, w, h, 12 * dpr); ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fill(); ctx.stroke(); }
        ctx.restore();
        const [x2, y2, w2, h2] = this.px(b.cur), a = [x + w / 2, y + h / 2], c = [x2 + w2 / 2, y2 + h2 / 2];
        if (Math.hypot(a[0] - c[0], a[1] - c[1]) > 8 * dpr) {
          const ang = Math.atan2(c[1] - a[1], c[0] - a[0]), L = 10 * dpr;
          ctx.save(); ctx.strokeStyle = ctx.fillStyle = "#fbbf24"; ctx.lineWidth = 2 * dpr;
          ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...c); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(...c); ctx.lineTo(c[0] - L * Math.cos(ang - .4), c[1] - L * Math.sin(ang - .4)); ctx.lineTo(c[0] - L * Math.cos(ang + .4), c[1] - L * Math.sin(ang + .4)); ctx.fill(); ctx.restore();
        }
      }
      const [x, y, w, h] = this.px(b.cur);
      ctx.save();
      rr(x, y, w, h, 16 * dpr);
      const sp = spriteOf(b);
      if (sp) {
        ctx.save(); ctx.globalAlpha = b.remove ? 0.55 : 0.45;
        ctx.drawImage(tint(sp, b.remove ? "#dc2626" : b.color || "#ffffff"), x, y, w, h); ctx.restore();
        rr(x, y, w, h, 16 * dpr);
      } else {
        ctx.fillStyle = b.remove ? "rgba(220,38,38,.30)" : b.color ? b.color + "55" : add ? "rgba(16,185,129,.20)" : "rgba(255,255,255,.16)";
        ctx.fill();
      }
      if (add) ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.lineWidth = (sel ? 2.5 : 1.5) * dpr;
      ctx.strokeStyle = b.remove ? "#dc2626" : add ? "#10b981" : sel ? "#fff" : "rgba(255,255,255,.75)";
      ctx.stroke(); ctx.setLineDash([]);
      if (b.remove) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); ctx.moveTo(x + w, y); ctx.lineTo(x, y + h); ctx.stroke(); }
      const label = `${idx}${b.mask ? " ◩" : ""}${add ? " +" : ""}${b.label ? " · " + b.label : b.new_text ? ` · "${b.new_text}"` : ""}`;
      ctx.font = `600 ${11 * dpr}px system-ui`;
      const tw = ctx.measureText(label).width + 10 * dpr, ly = Math.max(0, y - 18 * dpr);
      ctx.fillStyle = "rgba(17,17,17,.85)"; rr(x, ly, tw, 16 * dpr, 5 * dpr); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.fillText(label, x + 5 * dpr, ly + 12 * dpr);
      if (sel) {
        const hs = 10 * dpr;
        // rotate-style stalk like Nano Banana (decorative)
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w / 2, y - 14 * dpr); ctx.stroke();
        for (const [hx, hy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
          ctx.fillStyle = "#fff"; ctx.strokeStyle = "#111"; ctx.lineWidth = 1 * dpr;
          rr(hx - hs / 2, hy - hs / 2, hs, hs, 3 * dpr); ctx.fill(); ctx.stroke();
        }
      }
      ctx.restore();
    });
    if (this.drag?.m === "draw") {
      const [x, y, w, h] = this.px(this.drag.r);
      ctx.save(); ctx.setLineDash([5 * dpr, 4 * dpr]); ctx.strokeStyle = this.mode === "add" ? "#10b981" : "#fff"; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(x, y, w, h); ctx.restore();
    }
  }
}

app.registerExtension({
  name: "ideogram.editcanvas.v4",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE) return;
    const chain = (name, fn) => { const prev = nodeType.prototype[name]; nodeType.prototype[name] = function (...a) { const r = prev?.apply(this, a); fn.apply(this, a); return r; }; };
    chain("onNodeCreated", function () { console.info("[Ideogram Edit Canvas] editor v4 loaded"); this._ig = new Editor(this); this.setSize([Math.max(this.size[0], 560), this.size[1]]); });
    chain("onConfigure", function () { this._ig?.hideDataWidget(); this._ig?.load(); setTimeout(() => this._ig?.pullUpstream(), 300); });
    chain("onConnectionsChange", function () { setTimeout(() => this._ig?.pullUpstream(true), 50); });
    chain("onExecuted", function (msg) {
      if (!this._ig) return;
      if (msg?.ideogram_refs?.length) this._ig.setRefs(msg.ideogram_refs.map((x) => ({
        url: api.apiURL(`/view?filename=${encodeURIComponent(x.filename)}&type=${x.type}&subfolder=${encodeURIComponent(x.subfolder || "")}&t=${Date.now()}`),
      })));
      if (msg?.ideogram_masks) this._ig.setMasks(msg.ideogram_masks);
      this._ig.showOutput(msg?.ideogram_prompt?.[0], msg?.ideogram_warn);
    });
  },
});
