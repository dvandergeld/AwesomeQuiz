// Image editor shown during upload: crop to an aspect ratio, pan/zoom to frame the subject,
// rotate, and export a resized, re-encoded (WebP, JPEG/PNG fallback) image. Everything runs in
// the browser, so large phone photos never have to be uploaded and EXIF data (e.g. GPS) is dropped.
import { h, icon, t, modal, formatBytes, formatNumber } from './lib.js';

export const ASPECTS = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, original: null };
const MAX_WORK_SIZE = 4096; // longest side of the in-memory working copy
const MAX_ZOOM = 6;

/** Load a File/Blob or same-origin URL into an <img>. EXIF orientation is applied by the browser. */
export function loadImage(source) {
  return new Promise((resolve, reject) => {
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { if (typeof source !== 'string') URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { if (typeof source !== 'string') URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

/** Draw an image (optionally rotated by a multiple of 90°) onto a canvas, capped at MAX_WORK_SIZE. */
function workingCopy(img, rotation) {
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  const k = Math.min(1, MAX_WORK_SIZE / Math.max(w0, h0));
  const w = Math.round(w0 * k);
  const hh = Math.round(h0 * k);
  const turned = rotation % 180 !== 0;
  const c = document.createElement('canvas');
  c.width = turned ? hh : w;
  c.height = turned ? w : hh;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -hh / 2, w, hh);
  return c;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** Encode as WebP when the browser supports it; otherwise PNG (transparency) or JPEG. */
async function encode(canvas, transparent) {
  const webp = await toBlob(canvas, 'image/webp', 0.85);
  if (webp && webp.type === 'image/webp') return webp;
  if (transparent) return toBlob(canvas, 'image/png');
  return toBlob(canvas, 'image/jpeg', 0.86);
}

/**
 * Open the editor.
 * @param {File|Blob|string} source  file to edit, or URL of an already uploaded image
 * @param {object} opts
 *   aspects     allowed aspect keys, e.g. ['16:9', '4:3', '1:1', 'original']
 *   aspect      initial aspect key
 *   maxWidth / maxHeight  output size limits (px)
 *   transparent keep transparency (logos)
 *   title       dialog title
 * @returns {Promise<null | {blob, width, height, originalBytes, bytes, unchanged}>}
 */
export async function editImage(source, opts = {}) {
  const {
    aspects = ['16:9', '4:3', '1:1', 'original'], aspect: initialAspect = aspects[0],
    maxWidth = 1600, maxHeight = 1200, transparent = false, title = t('img.title'),
  } = opts;
  const img = await loadImage(source);
  const originalBytes = typeof source === 'string' ? null : source.size;

  let rotation = 0;
  let work = workingCopy(img, rotation);
  let aspectKey = aspects.includes(initialAspect) ? initialAspect : aspects[0];
  // transform: image drawn at (x, y) with scale s (CSS px per working-copy px); frame = crop rectangle
  let s = 1;
  let x = 0;
  let y = 0;
  let zoom = 1;
  let frame = { x: 0, y: 0, w: 0, h: 0 };
  let stageW = 0;
  let stageH = 0;
  let interacting = false;
  let touched = false; // has the user changed anything (crop/zoom/pan/rotate)?

  const canvas = h('canvas.imged-canvas', { tabindex: '0', 'aria-label': t('img.canvasLabel') });
  const ctx = canvas.getContext('2d');
  const zoomInput = h('input.imged-zoom', { type: 'range', min: '1', max: String(MAX_ZOOM), step: '0.01', value: '1', 'aria-label': t('img.zoom') });
  const info = h('p.imged-info');

  const currentAspect = () => ASPECTS[aspectKey] ?? work.width / work.height;
  const minScale = () => Math.max(frame.w / work.width, frame.h / work.height);

  function layout() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = window.devicePixelRatio || 1;
    stageW = r.width;
    stageH = r.height;
    canvas.width = Math.round(stageW * dpr);
    canvas.height = Math.round(stageH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const a = currentAspect();
    const pad = 0.86;
    let fw = stageW * pad;
    let fh = fw / a;
    if (fh > stageH * pad) { fh = stageH * pad; fw = fh * a; }
    frame = { x: (stageW - fw) / 2, y: (stageH - fh) / 2, w: fw, h: fh };
  }

  /** Fit the image so it covers the frame, centred, at the current zoom. */
  function reset() {
    zoom = 1;
    zoomInput.value = '1';
    s = minScale();
    x = frame.x + (frame.w - work.width * s) / 2;
    y = frame.y + (frame.h - work.height * s) / 2;
  }

  function clamp() {
    s = Math.max(s, minScale());
    x = Math.min(frame.x, Math.max(frame.x + frame.w - work.width * s, x));
    y = Math.min(frame.y, Math.max(frame.y + frame.h - work.height * s, y));
  }

  /** Zoom to an absolute zoom factor, keeping the stage point (cx, cy) fixed. */
  function zoomTo(z, cx = frame.x + frame.w / 2, cy = frame.y + frame.h / 2) {
    zoom = Math.min(MAX_ZOOM, Math.max(1, z));
    const ns = minScale() * zoom;
    x = cx - ((cx - x) / s) * ns;
    y = cy - ((cy - y) / s) * ns;
    s = ns;
    zoomInput.value = String(zoom);
    touched = true;
    clamp();
    draw();
  }

  /** Source rectangle (in working-copy pixels) and the output size: never upscaled, capped at max. */
  function outputSize() {
    const sw = frame.w / s;
    const sh = frame.h / s;
    const f = Math.min(1, maxWidth / sw, maxHeight / sh);
    return { sw, sh, w: Math.max(1, Math.round(sw * f)), h: Math.max(1, Math.round(sh * f)) };
  }

  function draw() {
    if (!stageW) return;
    ctx.clearRect(0, 0, stageW, stageH);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(work, x, y, work.width * s, work.height * s);
    // darken everything outside the crop frame
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, stageW, stageH);
    ctx.rect(frame.x, frame.y, frame.w, frame.h);
    ctx.fillStyle = 'rgba(12, 8, 24, 0.62)';
    ctx.fill('evenodd');
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.strokeRect(frame.x + 1, frame.y + 1, frame.w - 2, frame.h - 2);
    if (interacting) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 3; i++) {
        ctx.moveTo(frame.x + (frame.w * i) / 3, frame.y);
        ctx.lineTo(frame.x + (frame.w * i) / 3, frame.y + frame.h);
        ctx.moveTo(frame.x, frame.y + (frame.h * i) / 3);
        ctx.lineTo(frame.x + frame.w, frame.y + (frame.h * i) / 3);
      }
      ctx.stroke();
    }
    ctx.restore();
    const o = outputSize();
    info.textContent = t('img.info', {
      from: `${formatNumber(img.naturalWidth)} × ${formatNumber(img.naturalHeight)}${originalBytes ? ` · ${formatBytes(originalBytes)}` : ''}`,
      to: `${formatNumber(o.w)} × ${formatNumber(o.h)}`,
    });
  }

  // ---- pointer interaction: drag to pan, pinch / wheel to zoom ----
  const pointers = new Map();
  let pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    interacting = true;
    canvas.classList.add('dragging');
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom };
    }
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.offsetX, y: e.offsetY };
    pointers.set(e.pointerId, cur);
    touched = true;
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      zoomTo(pinch.zoom * (dist / pinch.dist), (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    x += cur.x - prev.x;
    y += cur.y - prev.y;
    clamp();
    draw();
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) { interacting = false; canvas.classList.remove('dragging'); draw(); }
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomTo(zoom * Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
  }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 40 : 10;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { e.preventDefault(); x += moves[e.key][0]; y += moves[e.key][1]; touched = true; clamp(); draw(); }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(zoom * 1.15); }
    if (e.key === '-') { e.preventDefault(); zoomTo(zoom / 1.15); }
  });
  zoomInput.addEventListener('input', () => zoomTo(Number(zoomInput.value)));

  // ---- toolbar ----
  const aspectSeg = aspects.length > 1 ? h('div.segmented.imged-aspects', { role: 'group', 'aria-label': t('img.aspect') },
    aspects.map((k) => h('button', {
      type: 'button', 'aria-pressed': String(k === aspectKey),
      onclick: (e) => {
        aspectKey = k;
        touched = true;
        aspectSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        e.currentTarget.setAttribute('aria-pressed', 'true');
        layout(); reset(); draw();
      },
    }, k === 'original' ? t('img.original') : k))) : null;

  const toolbar = h('div.imged-toolbar',
    aspectSeg,
    h('div.imged-zoomrow',
      h('button.icon-btn', { type: 'button', title: t('img.zoomOut'), 'aria-label': t('img.zoomOut'), onclick: () => zoomTo(zoom / 1.25) }, icon('minus')),
      zoomInput,
      h('button.icon-btn', { type: 'button', title: t('img.zoomIn'), 'aria-label': t('img.zoomIn'), onclick: () => zoomTo(zoom * 1.25) }, icon('plus'))),
    h('div.imged-actions',
      h('button.btn.btn-ghost.btn-sm', {
        type: 'button',
        onclick: () => { rotation = (rotation + 90) % 360; work = workingCopy(img, rotation); touched = true; layout(); reset(); draw(); },
      }, icon('rotate'), t('img.rotate')),
      h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: () => { reset(); draw(); } }, t('img.reset'))));

  async function render() {
    const o = outputSize();
    const out = document.createElement('canvas');
    out.width = o.w;
    out.height = o.h;
    const octx = out.getContext('2d');
    octx.imageSmoothingQuality = 'high';
    const sx = (frame.x - x) / s;
    const sy = (frame.y - y) / s;
    const webpOk = await toBlob(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), 'image/webp')
      .then((b) => b?.type === 'image/webp');
    if (!transparent && !webpOk) { octx.fillStyle = '#fff'; octx.fillRect(0, 0, o.w, o.h); }
    octx.drawImage(work, sx, sy, o.sw, o.sh, 0, 0, o.w, o.h);
    let blob = await encode(out, transparent);
    let unchanged = false;
    // Keep the original file if nothing was changed and it is already smaller than the re-encoded one.
    if (!touched && source instanceof Blob && /^image\/(png|jpeg|webp)$/.test(source.type) && source.size <= blob.size
      && o.w === img.naturalWidth && o.h === img.naturalHeight) {
      blob = source;
      unchanged = true;
    }
    return { blob, width: o.w, height: o.h, originalBytes, bytes: blob.size, unchanged };
  }

  return new Promise((resolve) => {
    let result = null;
    let ro = null;
    const body = h('div.imged',
      h('div.imged-stage', canvas),
      toolbar,
      info,
      h('p.hint.imged-hint', t('img.hint')));
    const m = modal({
      title,
      wide: true,
      body,
      actions: [
        { label: t('common.cancel') },
        {
          label: t('img.save'),
          variant: 'btn-primary',
          onClick: async (e) => {
            e.currentTarget.disabled = true;
            try { result = await render(); } catch { result = null; }
            return true;
          },
        },
      ],
      onClose: () => { ro?.disconnect(); resolve(result); },
    });
    m.dialog.classList.add('modal-imged');
    requestAnimationFrame(() => {
      layout(); reset(); draw();
      canvas.focus();
      ro = new ResizeObserver(() => {
        // keep the visible crop when the dialog resizes
        const cx = (frame.x + frame.w / 2 - x) / s;
        const cy = (frame.y + frame.h / 2 - y) / s;
        layout();
        s = minScale() * zoom;
        x = frame.x + frame.w / 2 - cx * s;
        y = frame.y + frame.h / 2 - cy * s;
        clamp(); draw();
      });
      ro.observe(canvas);
    });
  });
}
