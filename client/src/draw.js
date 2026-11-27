// The board has a fixed logical size so every screen sees the same drawing.
export const W = 1600;
export const H = 900;

export const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", sans-serif';
export const LINE_HEIGHT = 1.25;
export const HIGHLIGHT_SCALE = 4; // a highlighter stroke is this many times wider than the pen of the same size

const isFreehand = (s) => s.type === 'pen' || s.type === 'highlighter';
// Shapes defined by two corners (x1,y1)-(x2,y2) that can be filled.
export const BOXED = new Set(['rect', 'ellipse', 'diamond', 'triangle']);

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round1 = (n) => Math.round(n * 10) / 10;

// ---- text measuring (shared by drawing, the eraser, move/select and the editor) ----
let measureCtx;
export function textBounds(s) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = `${s.size}px ${FONT}`;
  const lines = s.text.split('\n');
  const w = Math.max(...lines.map((l) => measureCtx.measureText(l).width));
  return { x: s.x, y: s.y, w: Math.max(w, s.size * 0.5), h: lines.length * s.size * LINE_HEIGHT };
}

function drawArrowHead(ctx, s) {
  const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
  const len = Math.max(14, s.width * 4.5);
  const spread = Math.PI / 7;
  ctx.moveTo(s.x2, s.y2);
  ctx.lineTo(s.x2 - len * Math.cos(angle - spread), s.y2 - len * Math.sin(angle - spread));
  ctx.moveTo(s.x2, s.y2);
  ctx.lineTo(s.x2 - len * Math.cos(angle + spread), s.y2 - len * Math.sin(angle + spread));
}

function strokeFreehand(ctx, p, width) {
  if (p.length === 1) {
    ctx.beginPath();
    ctx.arc(p[0][0], p[0][1], width / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(p[0][0], p[0][1]);
  // Curve through midpoints so freehand strokes look smooth, not jagged
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2;
    const my = (p[i][1] + p[i + 1][1]) / 2;
    ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
  }
  const last = p[p.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.stroke();
}

function boxPath(ctx, s) {
  const x = Math.min(s.x1, s.x2);
  const y = Math.min(s.y1, s.y2);
  const w = Math.abs(s.x2 - s.x1);
  const h = Math.abs(s.y2 - s.y1);
  ctx.beginPath();
  if (s.type === 'rect') {
    ctx.rect(x, y, w, h);
  } else if (s.type === 'ellipse') {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (s.type === 'diamond') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x, y + h / 2);
    ctx.closePath();
  } else {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  }
}

export function drawShape(ctx, s) {
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.dash) {
    ctx.lineCap = 'butt';
    ctx.setLineDash([s.width * 3, s.width * 2.4]);
  }

  if (s.type === 'pen') {
    strokeFreehand(ctx, s.points, s.width);
  } else if (s.type === 'highlighter') {
    // One stroke at low alpha, so overlaps within a stroke don't darken
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = s.width * HIGHLIGHT_SCALE;
    ctx.lineCap = 'butt';
    strokeFreehand(ctx, s.points, s.width * HIGHLIGHT_SCALE);
  } else if (s.type === 'text') {
    ctx.font = `${s.size}px ${FONT}`;
    ctx.textBaseline = 'middle';
    const lh = s.size * LINE_HEIGHT;
    s.text.split('\n').forEach((line, i) => ctx.fillText(line, s.x, s.y + lh * (i + 0.5)));
  } else if (s.type === 'line' || s.type === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.stroke();
    if (s.type === 'arrow' && (s.x1 !== s.x2 || s.y1 !== s.y2)) {
      ctx.setLineDash([]); // the head is always solid, even on a dashed arrow
      ctx.lineCap = 'round';
      ctx.beginPath();
      drawArrowHead(ctx, s);
      ctx.stroke();
    }
  } else if (BOXED.has(s.type)) {
    boxPath(ctx, s);
    if (s.fill) { ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.stroke();
  }
  ctx.restore();
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// Used by the eraser and the move tool: is the point on (or close to) this shape?
export function hitShape(s, x, y) {
  if (s.type === 'text') {
    const b = textBounds(s);
    return x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - 8 && y <= b.y + b.h + 8;
  }
  const tol = (s.type === 'highlighter' ? s.width * HIGHLIGHT_SCALE : s.width) / 2 + 8;
  if (isFreehand(s)) {
    const p = s.points;
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) <= tol;
    for (let i = 1; i < p.length; i++) {
      if (distToSegment(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= tol) return true;
    }
    return false;
  }
  if (s.type === 'line' || s.type === 'arrow') return distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) <= tol;
  // boxed shapes: anywhere inside the bounding box
  return (
    x >= Math.min(s.x1, s.x2) - tol && x <= Math.max(s.x1, s.x2) + tol &&
    y >= Math.min(s.y1, s.y2) - tol && y <= Math.max(s.y1, s.y2) + tol
  );
}

// Box around a shape, used for the selection outline, resizing and the marquee.
export function shapeBounds(s) {
  if (s.type === 'text') return textBounds(s);
  if (isFreehand(s)) {
    const xs = s.points.map((p) => p[0]);
    const ys = s.points.map((p) => p[1]);
    const pad = (s.type === 'highlighter' ? s.width * HIGHLIGHT_SCALE : s.width) / 2;
    const x = Math.min(...xs) - pad;
    const y = Math.min(...ys) - pad;
    return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
  }
  const x = Math.min(s.x1, s.x2);
  const y = Math.min(s.y1, s.y2);
  return { x, y, w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) };
}

// One box around several shapes.
export function unionBounds(list) {
  if (!list.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const s of list) {
    const b = shapeBounds(s);
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function boxesOverlap(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

// Returns a copy of the shape shifted by (dx, dy).
export function moveShape(s, dx, dy) {
  if (isFreehand(s)) return { ...s, points: s.points.map(([x, y]) => [round1(x + dx), round1(y + dy)]) };
  if (s.type === 'text') return { ...s, x: round1(s.x + dx), y: round1(s.y + dy) };
  return { ...s, x1: round1(s.x1 + dx), y1: round1(s.y1 + dy), x2: round1(s.x2 + dx), y2: round1(s.y2 + dy) };
}

// Stretches a shape so the area `from` becomes the area `to` (used when dragging a resize handle).
// Works for a single shape or for a group, because every shape is mapped through the same two boxes.
export function resizeShape(s, from, to) {
  const sx = from.w > 0.5 ? to.w / from.w : 1;
  const sy = from.h > 0.5 ? to.h / from.h : 1;
  const mx = (x) => round1(to.x + (x - from.x) * sx);
  const my = (y) => round1(to.y + (y - from.y) * sy);
  if (isFreehand(s)) return { ...s, points: s.points.map(([x, y]) => [mx(x), my(y)]) };
  if (s.type === 'text') return { ...s, x: mx(s.x), y: my(s.y), size: clamp(Math.round(s.size * sy), 8, 200) };
  return { ...s, x1: mx(s.x1), y1: my(s.y1), x2: mx(s.x2), y2: my(s.y2) };
}

// Holding Shift: lines snap to 15° steps, boxed shapes become squares / circles.
export function constrainDrag(s, x2, y2) {
  const dx = x2 - s.x1;
  const dy = y2 - s.y1;
  if (s.type === 'line' || s.type === 'arrow') {
    const step = Math.PI / 12;
    const a = Math.round(Math.atan2(dy, dx) / step) * step;
    const len = Math.hypot(dx, dy);
    return [Math.round(s.x1 + len * Math.cos(a)), Math.round(s.y1 + len * Math.sin(a))];
  }
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  return [s.x1 + (dx < 0 ? -d : d), s.y1 + (dy < 0 ? -d : d)];
}