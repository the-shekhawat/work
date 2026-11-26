// The board has a fixed logical size so every screen sees the same drawing.
export const W = 1600;
export const H = 900;

export const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", sans-serif';
export const LINE_HEIGHT = 1.25;
export const HIGHLIGHT_SCALE = 4; // a highlighter stroke is this many times wider than the pen of the same size

const isFreehand = (s) => s.type === 'pen' || s.type === 'highlighter';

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

export function drawShape(ctx, s) {
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (s.type === 'pen') {
    strokeFreehand(ctx, s.points, s.width);
  } else if (s.type === 'highlighter') {
    // Draw on a see-through layer look: one stroke at low alpha, so overlaps within a stroke don't darken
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
    if (s.type === 'arrow' && (s.x1 !== s.x2 || s.y1 !== s.y2)) drawArrowHead(ctx, s);
    ctx.stroke();
  } else if (s.type === 'rect') {
    ctx.beginPath();
    ctx.rect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
    if (s.fill) { ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.stroke();
  } else if (s.type === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, Math.abs(s.x2 - s.x1) / 2, Math.abs(s.y2 - s.y1) / 2, 0, 0, Math.PI * 2);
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
  // rect / ellipse: anywhere inside the bounding box
  return (
    x >= Math.min(s.x1, s.x2) - tol && x <= Math.max(s.x1, s.x2) + tol &&
    y >= Math.min(s.y1, s.y2) - tol && y <= Math.max(s.y1, s.y2) + tol
  );
}

// Box around a shape, used to draw the selection outline.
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

// Returns a copy of the shape shifted by (dx, dy).
export function moveShape(s, dx, dy) {
  if (isFreehand(s)) return { ...s, points: s.points.map(([x, y]) => [x + dx, y + dy]) };
  if (s.type === 'text') return { ...s, x: s.x + dx, y: s.y + dy };
  return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
}
