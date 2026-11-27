import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowUpRight, BringToFront, Circle, Copy, Diamond, Download, Eraser, Ellipsis, Grid3x3, Hand, Highlighter,
  Keyboard, Link2, Maximize, MessageSquare, Minus, Move, PaintBucket, Pencil, Redo2, Square, Trash2, Triangle, Type,
  Undo2, Users, Video, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import {
  BOXED, H, LINE_HEIGHT, W, FONT, boxesOverlap, constrainDrag, drawShape, hitShape, moveShape, resizeShape,
  shapeBounds, textBounds, unionBounds,
} from '../draw.js';
import { useCall } from '../call/useCall.js';
import { createSocket } from '../transport.js';
import CallPanel from '../components/CallPanel.jsx';
import Chat from '../components/Chat.jsx';


const TOOLS = [
  { id: 'move', label: 'Select and move', key: 'v', Icon: Move },
  { id: 'pan', label: 'Pan', key: 'g', Icon: Hand },
  { id: 'pen', label: 'Pen', key: 'p', Icon: Pencil },
  { id: 'highlighter', label: 'Highlighter', key: 'h', Icon: Highlighter },
  { id: 'line', label: 'Line', key: 'l', Icon: Minus },
  { id: 'arrow', label: 'Arrow', key: 'a', Icon: ArrowUpRight },
  { id: 'rect', label: 'Rectangle', key: 'r', Icon: Square },
  { id: 'ellipse', label: 'Ellipse', key: 'o', Icon: Circle },
  { id: 'diamond', label: 'Diamond', key: 'd', Icon: Diamond },
  { id: 'triangle', label: 'Triangle', key: 'y', Icon: Triangle },
  { id: 'text', label: 'Text', key: 't', Icon: Type },
  { id: 'eraser', label: 'Eraser', key: 'e', Icon: Eraser },
];
const FONT_SIZES = [{ label: 'S', size: 20 }, { label: 'M', size: 32 }, { label: 'L', size: 56 }];
const FREEHAND = new Set(['pen', 'highlighter']);
const COLORS = ['#17202b', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
const WIDTHS = [2, 4, 8];
const SCALE = Math.min(2, window.devicePixelRatio || 1); // sharper lines on retina screens
const STATUS_TEXT = { connecting: 'Connecting', live: 'Live', offline: 'Reconnecting' };

const GRID = 40; // spacing of the grid (and of snapping) in board units
const PAD = 6; // gap between a selected shape and its outline
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const HISTORY_LIMIT = 100;
const OPPOSITE = { nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' };
const PAD_OFFSET = { nw: [PAD, PAD], ne: [-PAD, PAD], se: [-PAD, -PAD], sw: [PAD, -PAD] };
const SHORTCUTS = [
  ['Tools', 'V select · G pan · P pen · H highlighter · L line · A arrow · R rectangle · O ellipse · D diamond · Y triangle · T text · E eraser'],
  ['Undo / redo', 'Ctrl+Z · Ctrl+Shift+Z or Ctrl+Y'],
  ['Copy, cut, paste', 'Ctrl+C · Ctrl+X · Ctrl+V · duplicate with Ctrl+D'],
  ['Select', 'Drag on empty space to select several · Shift+click to add · Ctrl+A for all'],
  ['Edit selection', 'Drag a corner to resize · arrow keys nudge (Shift = 10) · Delete removes · ] brings to front'],
  ['While drawing', 'Hold Shift for straight lines (15° steps), squares and circles'],
  ['View', 'Space + drag or middle mouse to pan · Ctrl + wheel or pinch to zoom · + / − zoom · 0 fit'],
];

const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
const sameShape = (a, b) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
};
const invert = (e) => ({
  add: e.del ?? [],
  del: e.add ?? [],
  upd: (e.upd ?? []).map(({ prev, next }) => ({ prev: next, next: prev })),
});

export default function Whiteboard() {
  const { code } = useParams();
  const { token, user, signOut } = useAuth();

  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const socketRef = useRef(null);
  const shapesRef = useRef([]);   // source of truth for event handlers (avoids stale state)
  const undoRef = useRef([]);     // my actions, newest last. Each is {add, del, upd:[{prev,next}]}
  const redoRef = useRef([]);
  const editorRef = useRef(null); // the text box being typed in (mirrors `editor` state)
  const gesture = useRef(null);   // the pointer action in progress (draw, move, resize, pan, ...)
  const pointers = useRef(new Map()); // active pointers, for pinch zoom
  const toastTimer = useRef(null);
  const nudgeRef = useRef(null);  // arrow-key nudges waiting to be saved
  const clipboard = useRef({ shapes: [], n: 0 });
  const customTimer = useRef(null);
  const spaceRef = useRef(false);
  const viewRef = useRef({ z: 1, x: 0, y: 0 });
  const selectedRef = useRef([]);
  const toolRef = useRef('pen');
  const gridRef = useRef(false);
  const statusRef = useRef('connecting');
  const actions = useRef({}); // latest versions of the action functions, for window-level key handlers

  const [shapes, setShapes] = useState([]);
  const [draft, setDraft] = useState(null);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [fill, setFill] = useState(false);
  const [dash, setDash] = useState(false);
  const [fontSize, setFontSize] = useState(32);
  const [editor, setEditor] = useState(null); // {x, y, text, size, color, existing}
  const [selected, setSelected] = useState([]); // ids of selected shapes
  const [marquee, setMarquee] = useState(null);
  const [view, setViewState] = useState({ z: 1, x: 0, y: 0 });
  const [grid, setGrid] = useState(false);
  const [panning, setPanning] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [tick, setTick] = useState(0); // bumps on window resize so handles are redrawn at the right size
  const textRef = useRef(null);
  const [status, setStatus] = useState('connecting'); // connecting | live | offline | missing
  const [room, setRoom] = useState(null);
  const [isOwner, setIsOwner] = useState(false);
  const [people, setPeople] = useState(1);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [messages, setMessages] = useState([]);
  const [dockOpen, setDockOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const dockOpenRef = useRef(false);

  toolRef.current = tool;
  gridRef.current = grid;
  statusRef.current = status;

  const commit = useCallback((next) => {
    shapesRef.current = next;
    setShapes(next);
  }, []);

  const select = useCallback((ids) => {
    selectedRef.current = ids;
    setSelected(ids);
  }, []);

  const setView = useCallback((v) => {
    viewRef.current = v;
    setViewState(v);
  }, []);

  const showNotice = useCallback((text) => {
    setNotice(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(''), 3500);
  }, []);

  const send = useCallback((msg) => {
    const ws = socketRef.current;
    if (ws?.readyState === 1) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  const call = useCall(send);
  const { onMessage: onCallMessage, onSocketLost: onCallLost, onSocketReady: onCallReady, stop: stopCall } = call;

  // ---- history (undo / redo) ----
  const syncHistory = useCallback(() => setHist({ undo: undoRef.current.length, redo: redoRef.current.length }), []);

  const record = useCallback((entry) => {
    undoRef.current.push(entry);
    if (undoRef.current.length > HISTORY_LIMIT) undoRef.current.shift();
    redoRef.current = [];
    syncHistory();
  }, [syncHistory]);

  const resetHistory = useCallback(() => {
    undoRef.current = [];
    redoRef.current = [];
    syncHistory();
  }, [syncHistory]);

  // Applies one history entry. Returns false when nothing in it exists any more (someone else erased it).
  const runEntry = useCallback((e) => {
    let list = shapesRef.current;
    const has = (id) => list.some((s) => s.id === id);
    let did = false;
    for (const s of e.del ?? []) {
      if (!has(s.id)) continue;
      list = list.filter((x) => x.id !== s.id);
      send({ type: 'delete_shape', id: s.id });
      did = true;
    }
    for (const s of e.add ?? []) {
      if (has(s.id)) continue;
      list = [...list, s];
      send({ type: 'add_shape', shape: s });
      did = true;
    }
    for (const { next } of e.upd ?? []) {
      if (!has(next.id)) continue;
      list = list.map((x) => (x.id === next.id ? next : x));
      send({ type: 'update_shape', shape: next });
      did = true;
    }
    if (did) commit(list);
    return did;
  }, [commit, send]);

  const selectedShapes = useCallback(() => {
    const ids = new Set(selectedRef.current);
    return shapesRef.current.filter((s) => ids.has(s.id));
  }, []);

  // Saves arrow-key nudges as one undoable step.
  const flushNudge = useCallback(() => {
    const n = nudgeRef.current;
    if (!n) return;
    nudgeRef.current = null;
    clearTimeout(n.timer);
    const changes = [];
    n.orig.forEach((prev, id) => {
      const next = shapesRef.current.find((s) => s.id === id);
      if (next && next !== prev) changes.push({ prev, next });
    });
    if (!changes.length) return;
    changes.forEach((c) => send({ type: 'update_shape', shape: c.next }));
    record({ upd: changes });
  }, [send, record]);

  // Sends the result of a move / resize / restyle and makes it undoable.
  const saveChanges = useCallback((origs, latest) => {
    const changes = [];
    latest.forEach((next, id) => {
      const prev = origs.get(id);
      if (prev && next !== prev) changes.push({ prev, next });
    });
    if (!changes.length) return;
    let ok = true;
    changes.forEach((c) => { ok = send({ type: 'update_shape', shape: c.next }) && ok; });
    if (!ok) showNotice('Connection lost. The change was not saved.');
    record({ upd: changes });
  }, [send, record, showNotice]);

  function toggleChat() {
    const next = !dockOpen;
    dockOpenRef.current = next;
    setDockOpen(next);
    if (next) setUnread(0);
  }

  function startCall() {
    dockOpenRef.current = true;
    setDockOpen(true);
    setUnread(0);
    if (!call.active) call.start();
  }

  const sendChat = useCallback((text) => {
    const ok = send({ type: 'chat', text });
    if (!ok) showNotice('Not connected. Your message was not sent.');
    return ok;
  }, [send, showNotice]);

  // ---- connection: join the room, receive changes, reconnect if the link drops ----
  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer;
    commit([]);
    resetHistory();
    select([]);
    setRoom(null);
    setMessages([]);
    setUnread(0);
    setStatus('connecting');

    function connect() {
      const ws = createSocket({ code, token });
      socketRef.current = ws;

      ws.onopen = () => ws.send(JSON.stringify({ type: 'join', code }));

      ws.onmessage = (event) => {
        let m;
        try { m = JSON.parse(event.data); } catch { return; }

        if (m.type === 'init') {
          retry = 0;
          setRoom(m.room);
          setIsOwner(m.isOwner);
          commit(m.shapes);
          setMessages(m.messages ?? []);
          select(selectedRef.current.filter((id) => m.shapes.some((s) => s.id === id)));
          setStatus('live');
          onCallReady(); // rejoin the call after a reconnect
        } else if (m.type === 'shape_added') {
          if (!shapesRef.current.some((s) => s.id === m.shape.id)) commit([...shapesRef.current, m.shape]);
        } else if (m.type === 'shape_updated') {
          commit(shapesRef.current.map((s) => (s.id === m.shape.id ? m.shape : s)));
        } else if (m.type === 'shape_deleted') {
          commit(shapesRef.current.filter((s) => s.id !== m.id));
        } else if (m.type === 'cleared') {
          commit([]);
          resetHistory();
        } else if (m.type === 'presence') {
          setPeople(m.count);
        } else if (m.type === 'chat') {
          setMessages((list) => (list.some((x) => x.id === m.message.id) ? list : [...list, m.message]));
          if (!dockOpenRef.current) setUnread((n) => n + 1);
        } else if (m.type === 'call_peers' || m.type === 'signal' || m.type === 'call_peer_left') {
          onCallMessage(m);
        } else if (m.type === 'error') {
          if (m.code === 'not_found') {
            closed = true;
            setStatus('missing');
            ws.close();
          } else if (m.code === 'call_full') {
            stopCall(false);
            showNotice(m.message);
          } else {
            showNotice(m.message);
          }
        }
      };

      ws.onclose = (event) => {
        if (closed) return;
        onCallLost();
        if (event.code === 4401) return signOut(); // token rejected
        setStatus('offline');
        retry += 1;
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry, 10000));
      };
    }

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(nudgeRef.current?.timer);
      nudgeRef.current = null;
      socketRef.current?.close();
      stopCall(false); // a call belongs to one board
    };
  }, [code, token, commit, select, resetHistory, showNotice, signOut, onCallMessage, onCallLost, onCallReady, stopCall]);

  // Forget selected shapes that someone else deleted.
  useEffect(() => {
    if (!selected.length) return;
    const ids = new Set(shapes.map((s) => s.id));
    if (selected.some((id) => !ids.has(id))) select(selected.filter((id) => ids.has(id)));
  }, [shapes, selected, select]);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener('resize', bump);
    return () => window.removeEventListener('resize', bump);
  }, []);

  const editing = !!editor;
  useEffect(() => {
    if (!editing) return;
    const el = textRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  // ---- geometry helpers ----
  const screenScale = () => {
    const r = canvasRef.current?.getBoundingClientRect();
    return r && r.width ? r.width / W : 1; // screen pixels per board unit (includes zoom)
  };
  const snapV = (v) => (gridRef.current ? Math.round(v / GRID) * GRID : v);

  function point(e) {
    const r = canvasRef.current.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) * W) / r.width), Math.round(((e.clientY - r.top) * H) / r.height)];
  }

  // Which corner handle of the selection (if any) is at this board point?
  function handleAt(x, y) {
    if (toolRef.current !== 'move' || !selectedRef.current.length) return null;
    const b = unionBounds(selectedShapes());
    if (!b) return null;
    const reach = 11 / Math.max(screenScale(), 0.05);
    const corners = { nw: [b.x - PAD, b.y - PAD], ne: [b.x + b.w + PAD, b.y - PAD], se: [b.x + b.w + PAD, b.y + b.h + PAD], sw: [b.x - PAD, b.y + b.h + PAD] };
    return Object.keys(corners).find((k) => Math.hypot(x - corners[k][0], y - corners[k][1]) <= reach) ?? null;
  }

  // ---- rendering ----
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);

    if (grid) {
      ctx.fillStyle = '#c5ced8';
      for (let x = GRID; x < W; x += GRID) for (let y = GRID; y < H; y += GRID) ctx.fillRect(x - 1, y - 1, 2, 2);
    }

    const hidden = editor?.existing?.id; // the text being edited is shown by the editor instead
    shapes.forEach((s) => s.id !== hidden && drawShape(ctx, s));
    if (draft) drawShape(ctx, draft);

    if (tool === 'move' && selected.length) {
      const ids = new Set(selected);
      const picked = shapes.filter((s) => ids.has(s.id));
      const k = Math.max(canvasRef.current.getBoundingClientRect().width / W, 0.05);
      ctx.save();
      ctx.strokeStyle = '#1971c2';
      ctx.lineWidth = 1.5 / k;
      if (picked.length > 1) {
        picked.forEach((s) => {
          const b = shapeBounds(s);
          ctx.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4);
        });
      }
      const b = unionBounds(picked);
      if (b) {
        ctx.setLineDash([6 / k, 4 / k]);
        ctx.strokeRect(b.x - PAD, b.y - PAD, b.w + PAD * 2, b.h + PAD * 2);
        ctx.setLineDash([]);
        const hs = 9 / k;
        ctx.fillStyle = '#fff';
        [[b.x - PAD, b.y - PAD], [b.x + b.w + PAD, b.y - PAD], [b.x + b.w + PAD, b.y + b.h + PAD], [b.x - PAD, b.y + b.h + PAD]].forEach(([cx, cy]) => {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        });
      }
      ctx.restore();
    }

    if (marquee) {
      const k = Math.max(canvasRef.current.getBoundingClientRect().width / W, 0.05);
      ctx.save();
      ctx.fillStyle = 'rgba(25, 113, 194, 0.08)';
      ctx.strokeStyle = '#1971c2';
      ctx.lineWidth = 1 / k;
      ctx.fillRect(marquee.x, marquee.y, marquee.w, marquee.h);
      ctx.strokeRect(marquee.x, marquee.y, marquee.w, marquee.h);
      ctx.restore();
    }
  }, [shapes, draft, status, editor, tool, selected, grid, marquee, view.z, tick]);

  // ---- erasing ----
  function erase(x, y, g) {
    const hit = shapesRef.current.filter((s) => hitShape(s, x, y));
    if (!hit.length) return;
    const ids = new Set(hit.map((s) => s.id));
    commit(shapesRef.current.filter((s) => !ids.has(s.id)));
    hit.forEach((s) => {
      g.removed.push(s);
      send({ type: 'delete_shape', id: s.id });
    });
  }

  const topShapeAt = (x, y, only) => [...shapesRef.current].reverse().find((s) => (!only || s.type === only) && hitShape(s, x, y));

  const replaceShape = (next) => commit(shapesRef.current.map((s) => (s.id === next.id ? next : s)));

  // ---- text box ----
  function openEditor(next) {
    editorRef.current = next;
    setEditor(next);
  }

  function changeEditor(patch) {
    editorRef.current = { ...editorRef.current, ...patch };
    setEditor(editorRef.current);
  }

  function commitEditor() {
    const ed = editorRef.current;
    if (!ed) return;
    editorRef.current = null;
    setEditor(null);
    const text = ed.text.replace(/\s+$/, '');

    if (ed.existing) {
      if (!text.trim()) {
        commit(shapesRef.current.filter((s) => s.id !== ed.existing.id)); // emptied the box: remove the text
        send({ type: 'delete_shape', id: ed.existing.id });
        record({ del: [ed.existing] });
      } else if (text !== ed.existing.text) {
        const next = { ...ed.existing, text };
        replaceShape(next);
        record({ upd: [{ prev: ed.existing, next }] });
        send({ type: 'update_shape', shape: next });
      }
    } else if (text.trim()) {
      const s = { id: crypto.randomUUID(), type: 'text', color: ed.color, width: 2, size: ed.size, x: ed.x, y: ed.y, text };
      commit([...shapesRef.current, s]);
      record({ add: [s] });
      if (!send({ type: 'add_shape', shape: s })) showNotice('Connection lost. Your text was not saved.');
    }
  }

  function editText(shape) {
    select([]);
    openEditor({ x: shape.x, y: shape.y, text: shape.text, size: shape.size, color: shape.color, existing: shape });
  }

  function onDoubleClick(e) {
    if (status !== 'live' || editorRef.current || (tool !== 'move' && tool !== 'text')) return;
    const [x, y] = point(e);
    const hit = topShapeAt(x, y, 'text');
    if (hit) editText(hit);
  }

  // ---- pointer gestures ----
  function cancelGesture() {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const live = g.move ?? g.resize;
    if (live) commit(shapesRef.current.map((s) => live.origs.get(s.id) ?? s)); // put the shapes back
    if (g.erase && g.removed.length) record({ del: g.removed });
    setDraft(null);
    setMarquee(null);
    setPanning(false);
  }

  function startPinch() {
    cancelGesture();
    const [a, b] = [...pointers.current.values()];
    const rect = canvasRef.current.getBoundingClientRect();
    gesture.current = {
      pinch: {
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mid0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        c0: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        v0: viewRef.current,
      },
    };
  }

  function onDown(e) {
    const isMouse = e.pointerType === 'mouse';
    if (isMouse && e.button !== 0 && e.button !== 1) return;
    if (editorRef.current) return commitEditor(); // a click elsewhere finishes the text box
    flushNudge();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && !isMouse) return startPinch();
    if (pointers.current.size > 1) return;

    if (e.button === 1 || tool === 'pan' || spaceRef.current) {
      e.preventDefault();
      gesture.current = { pan: { sx: e.clientX, sy: e.clientY, v0: viewRef.current } };
      setPanning(true);
      return;
    }
    if (status !== 'live') return showNotice('Reconnecting. Try again in a moment.');
    const [rx, ry] = point(e);

    if (tool === 'eraser') {
      const g = { erase: true, removed: [] };
      gesture.current = g;
      erase(rx, ry, g);
      return;
    }
    if (tool === 'text') {
      // The box opens on release, so the click can't steal focus back from it.
      gesture.current = { text: { x: snapV(rx), y: snapV(ry), target: topShapeAt(rx, ry, 'text') } };
      return;
    }

    if (tool === 'move') {
      const handle = handleAt(rx, ry);
      if (handle) {
        const origs = new Map(selectedShapes().map((s) => [s.id, s]));
        const from = unionBounds([...origs.values()]);
        const corner = { nw: [from.x, from.y], ne: [from.x + from.w, from.y], se: [from.x + from.w, from.y + from.h], sw: [from.x, from.y + from.h] };
        gesture.current = { resize: { origs, from, anchor: corner[OPPOSITE[handle]], off: PAD_OFFSET[handle], latest: null } };
        return;
      }
      const hit = topShapeAt(rx, ry);
      if (hit && e.shiftKey) {
        const has = selectedRef.current.includes(hit.id);
        select(has ? selectedRef.current.filter((id) => id !== hit.id) : [...selectedRef.current, hit.id]);
        return;
      }
      if (hit) {
        if (!selectedRef.current.includes(hit.id)) {
          select([hit.id]);
          // show the shape's own style in the toolbar, so changing it feels natural
          setColor(hit.color);
          if (hit.type !== 'text') setWidth(hit.width);
          if (BOXED.has(hit.type)) setFill(!!hit.fill);
          setDash(!!hit.dash);
        }
        const origs = new Map(selectedShapes().map((s) => [s.id, s]));
        gesture.current = { move: { origs, sx: rx, sy: ry, box: unionBounds([...origs.values()]), moved: false, latest: null } };
        return;
      }
      // empty space: start a selection rectangle
      const base = e.shiftKey ? selectedRef.current : [];
      if (!e.shiftKey) select([]);
      gesture.current = { marquee: { x0: rx, y0: ry, base } };
      return;
    }

    // drawing tools
    const freehand = FREEHAND.has(tool);
    const x = freehand ? rx : snapV(rx);
    const y = freehand ? ry : snapV(ry);
    const base = { id: crypto.randomUUID(), type: tool, color, width, ...(dash && !freehand ? { dash: true } : {}) };
    const shape = freehand
      ? { ...base, points: [[x, y]] }
      : { ...base, x1: x, y1: y, x2: x, y2: y, ...(BOXED.has(tool) ? { fill } : {}) };
    gesture.current = { shape };
    setDraft(shape);
  }

  function onMove(e) {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;

    if (!g) {
      if (e.pointerType === 'mouse' && tool === 'move') {
        const [hx, hy] = point(e);
        const h = handleAt(hx, hy);
        e.currentTarget.style.cursor = h ? (h === 'nw' || h === 'se' ? 'nwse-resize' : 'nesw-resize') : '';
      }
      return;
    }

    if (g.pinch) {
      const [a, b] = [...pointers.current.values()];
      if (!b) return;
      const p = g.pinch;
      const z = clampZoom((p.v0.z * Math.hypot(a.x - b.x, a.y - b.y)) / p.d0);
      const ratio = z / p.v0.z;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setView({
        z,
        x: p.v0.x + mid.x - ratio * (p.mid0.x - p.c0.x) - p.c0.x,
        y: p.v0.y + mid.y - ratio * (p.mid0.y - p.c0.y) - p.c0.y,
      });
      return;
    }
    if (g.pan) {
      setView({ z: g.pan.v0.z, x: g.pan.v0.x + e.clientX - g.pan.sx, y: g.pan.v0.y + e.clientY - g.pan.sy });
      return;
    }

    const [rx, ry] = point(e);
    if (g.erase) return erase(rx, ry, g);
    if (g.text) return;

    if (g.marquee) {
      const m = g.marquee;
      const box = { x: Math.min(m.x0, rx), y: Math.min(m.y0, ry), w: Math.abs(rx - m.x0), h: Math.abs(ry - m.y0) };
      setMarquee(box);
      const hit = shapesRef.current.filter((s) => boxesOverlap(shapeBounds(s), box)).map((s) => s.id);
      select([...new Set([...m.base, ...hit])]);
      return;
    }

    if (g.move) {
      const m = g.move;
      if (!m.moved && Math.hypot(rx - m.sx, ry - m.sy) < 3) return; // a click, not a drag
      m.moved = true;
      let dx = rx - m.sx;
      let dy = ry - m.sy;
      if (gridRef.current) {
        dx = snapV(m.box.x + dx) - m.box.x;
        dy = snapV(m.box.y + dy) - m.box.y;
      }
      const latest = new Map();
      m.origs.forEach((o, id) => latest.set(id, moveShape(o, dx, dy)));
      m.latest = latest;
      commit(shapesRef.current.map((s) => latest.get(s.id) ?? s));
      return;
    }

    if (g.resize) {
      const r = g.resize;
      const [ax, ay] = r.anchor;
      let px = rx + r.off[0];
      let py = ry + r.off[1];
      if (e.shiftKey && r.from.w > 0 && r.from.h > 0) {
        const k = Math.max(Math.abs(px - ax) / r.from.w, Math.abs(py - ay) / r.from.h); // keep the proportions
        px = ax + (px < ax ? -1 : 1) * r.from.w * k;
        py = ay + (py < ay ? -1 : 1) * r.from.h * k;
      } else if (gridRef.current) {
        px = snapV(px);
        py = snapV(py);
      }
      const to = { x: Math.min(ax, px), y: Math.min(ay, py), w: Math.max(Math.abs(px - ax), 4), h: Math.max(Math.abs(py - ay), 4) };
      const latest = new Map();
      r.origs.forEach((o, id) => latest.set(id, resizeShape(o, r.from, to)));
      r.latest = latest;
      commit(shapesRef.current.map((s) => latest.get(s.id) ?? s));
      return;
    }

    const s = g.shape;
    if (FREEHAND.has(s.type)) {
      const last = s.points[s.points.length - 1];
      if (Math.hypot(rx - last[0], ry - last[1]) < 2 || s.points.length >= 4000) return;
      s.points.push([rx, ry]);
      setDraft({ ...s });
    } else {
      let x2 = rx;
      let y2 = ry;
      if (e.shiftKey) [x2, y2] = constrainDrag(s, x2, y2);
      else { x2 = snapV(x2); y2 = snapV(y2); }
      g.shape = { ...s, x2, y2 };
      setDraft(g.shape);
    }
  }

  function onUp(e) {
    pointers.current.delete(e.pointerId);
    e.currentTarget.style.cursor = '';
    const g = gesture.current;
    if (!g) return;

    if (g.pinch) {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    gesture.current = null;

    if (g.pan) return setPanning(false);
    if (g.marquee) return setMarquee(null);
    if (g.erase) {
      if (g.removed.length) record({ del: g.removed });
      return;
    }
    if (g.text) {
      const { x, y, target } = g.text;
      if (target) editText(target);
      else openEditor({ x, y, text: '', size: fontSize, color, existing: null });
      return;
    }
    const edit = g.move ?? g.resize;
    if (edit) {
      if (edit.latest) saveChanges(edit.origs, edit.latest);
      return;
    }

    setDraft(null);
    const s = g.shape;
    if (!FREEHAND.has(s.type) && s.x1 === s.x2 && s.y1 === s.y2) return; // ignore a click with no drag
    commit([...shapesRef.current, s]);
    record({ add: [s] });
    if (!send({ type: 'add_shape', shape: s })) showNotice('Connection lost. Your last shape was not saved.');
  }

  // ---- actions on the selection ----
  function undo() {
    flushNudge();
    while (undoRef.current.length) {
      const e = undoRef.current.pop();
      if (runEntry(invert(e))) {
        redoRef.current.push(e);
        break;
      }
    }
    syncHistory();
  }

  function redo() {
    flushNudge();
    while (redoRef.current.length) {
      const e = redoRef.current.pop();
      if (runEntry(e)) {
        undoRef.current.push(e);
        break;
      }
    }
    syncHistory();
  }

  function deleteSelected() {
    flushNudge();
    const sel = selectedShapes();
    if (!sel.length) return;
    const ids = new Set(sel.map((s) => s.id));
    commit(shapesRef.current.filter((s) => !ids.has(s.id)));
    sel.forEach((s) => send({ type: 'delete_shape', id: s.id }));
    record({ del: sel });
    select([]);
  }

  function copySelected() {
    flushNudge();
    const sel = selectedShapes();
    if (!sel.length) return false;
    clipboard.current = { shapes: sel, n: 0 };
    return true;
  }

  function pasteShapes(source, offset) {
    if (statusRef.current !== 'live') return showNotice('Reconnecting. Try again in a moment.');
    const copies = source.map((s) => ({ ...moveShape(s, offset, offset), id: crypto.randomUUID() }));
    commit([...shapesRef.current, ...copies]);
    copies.forEach((s) => send({ type: 'add_shape', shape: s }));
    record({ add: copies });
    setTool('move');
    select(copies.map((s) => s.id));
  }

  function paste() {
    const c = clipboard.current;
    if (!c.shapes.length) return;
    c.n += 1;
    pasteShapes(c.shapes, 24 * c.n);
  }

  function duplicate() {
    flushNudge();
    const sel = selectedShapes();
    if (sel.length) pasteShapes(sel, 24);
  }

  function cut() {
    if (copySelected()) deleteSelected();
  }

  // Layer order is the order shapes were added, so "bring to front" removes and re-adds them.
  function bringToFront() {
    flushNudge();
    const sel = selectedShapes();
    if (!sel.length) return;
    const ids = new Set(sel.map((s) => s.id));
    commit([...shapesRef.current.filter((s) => !ids.has(s.id)), ...sel]);
    sel.forEach((s) => {
      send({ type: 'delete_shape', id: s.id });
      send({ type: 'add_shape', shape: s });
    });
  }

  function nudgeSelected(dx, dy) {
    const sel = selectedShapes();
    if (!sel.length) return;
    if (!nudgeRef.current) nudgeRef.current = { orig: new Map(sel.map((s) => [s.id, s])), timer: null };
    const ids = new Set(sel.map((s) => s.id));
    commit(shapesRef.current.map((s) => (ids.has(s.id) ? moveShape(s, dx, dy) : s)));
    clearTimeout(nudgeRef.current.timer);
    nudgeRef.current.timer = setTimeout(flushNudge, 400);
  }

  function selectAll() {
    setTool('move');
    select(shapesRef.current.map((s) => s.id));
  }

  // Applies a style change to the selected shapes. Returns true if something was selected.
  function applyStyle(patch) {
    flushNudge();
    const sel = selectedShapes();
    if (!sel.length) return false;
    const origs = new Map();
    const latest = new Map();
    sel.forEach((prev) => {
      const next = { ...prev };
      if (patch.color) next.color = patch.color;
      if (patch.width && prev.type !== 'text') next.width = patch.width;
      if (patch.size && prev.type === 'text') next.size = patch.size;
      if ('fill' in patch && BOXED.has(prev.type)) next.fill = patch.fill;
      if ('dash' in patch && !FREEHAND.has(prev.type) && prev.type !== 'text') {
        if (patch.dash) next.dash = true;
        else delete next.dash;
      }
      if (!sameShape(prev, next)) {
        origs.set(prev.id, prev);
        latest.set(prev.id, next);
      }
    });
    if (!latest.size) return true;
    commit(shapesRef.current.map((s) => latest.get(s.id) ?? s));
    saveChanges(origs, latest);
    return true;
  }

  const hasSelection = tool === 'move' && selected.length > 0;

  function chooseTool(id) {
    flushNudge();
    setTool(id);
    select([]);
  }

  function pickColor(c) {
    setColor(c);
    if (hasSelection) applyStyle({ color: c });
    else if (tool === 'eraser' || tool === 'move' || tool === 'pan') setTool('pen');
  }

  // The colour picker fires continuously while dragging, so wait until it settles before saving.
  function pickCustomColor(c) {
    setColor(c);
    clearTimeout(customTimer.current);
    customTimer.current = setTimeout(() => {
      if (selectedRef.current.length && toolRef.current === 'move') applyStyle({ color: c });
      else if (['eraser', 'move', 'pan'].includes(toolRef.current)) setTool('pen');
    }, 350);
  }

  function pickWidth(w) {
    setWidth(w);
    if (hasSelection) applyStyle({ width: w });
  }

  function pickFontSize(size) {
    setFontSize(size);
    if (hasSelection) applyStyle({ size });
  }

  function toggleFill() {
    const f = !fill;
    setFill(f);
    if (hasSelection) applyStyle({ fill: f });
  }

  function toggleDash() {
    const d = !dash;
    setDash(d);
    if (hasSelection) applyStyle({ dash: d });
  }

  // ---- view: zoom and pan ----
  function zoomAt(factor, sx, sy) {
    const v = viewRef.current;
    const z = clampZoom(v.z * factor);
    const ratio = z / v.z;
    if (ratio === 1) return;
    const r = canvasRef.current.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    setView({ z, x: v.x + (sx - cx) * (1 - ratio), y: v.y + (sy - cy) * (1 - ratio) });
  }

  function zoomBy(factor) {
    const r = canvasRef.current.getBoundingClientRect();
    zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  const fitView = () => setView({ z: 1, x: 0, y: 0 });

  // ---- board-level actions ----
  function clearBoard() {
    if (!window.confirm('Clear the whole board for everyone? This can’t be undone.')) return;
    commit([]);
    select([]);
    resetHistory();
    send({ type: 'clear' });
  }

  function download() {
    const out = document.createElement('canvas');
    out.width = W * SCALE;
    out.height = H * SCALE;
    const ctx = out.getContext('2d');
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    shapesRef.current.forEach((s) => drawShape(ctx, s));
    out.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${room?.name || 'board'}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/room/${code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      showNotice(`Couldn’t copy. Share this code instead: ${code}`);
    }
  }

  // Window-level handlers always call the latest versions of the functions above.
  actions.current = {
    undo, redo, deleteSelected, copySelected, paste, duplicate, cut, bringToFront, nudgeSelected, selectAll,
    chooseTool, zoomBy, zoomAt, fitView,
  };

  // ---- keyboard ----
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return; // typing, not a shortcut
      const a = actions.current;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === ' ') {
        if (t instanceof HTMLElement && t.closest('button, a, summary')) return; // let keyboard users press buttons
        e.preventDefault();
        if (!e.repeat) { spaceRef.current = true; setSpaceDown(true); }
        return;
      }
      if (e.key === 'Escape') { setHelpOpen(false); setSelected([]); selectedRef.current = []; return; }
      if (e.key === '?') { setHelpOpen((v) => !v); return; }

      if (mod) {
        if (key === 'z') { e.preventDefault(); if (e.shiftKey) a.redo(); else a.undo(); }
        else if (key === 'y') { e.preventDefault(); a.redo(); }
        else if (key === 'c') { if (a.copySelected()) e.preventDefault(); }
        else if (key === 'x') { e.preventDefault(); a.cut(); }
        else if (key === 'v') { e.preventDefault(); a.paste(); }
        else if (key === 'd') { e.preventDefault(); a.duplicate(); }
        else if (key === 'a') { e.preventDefault(); a.selectAll(); }
        return;
      }
      if (e.altKey) return;

      const selecting = toolRef.current === 'move' && selectedRef.current.length > 0;
      if (selecting) {
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); a.deleteSelected(); return; }
        if (e.key === ']') { a.bringToFront(); return; }
        const step = e.shiftKey ? 10 : 1;
        const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (arrows[e.key]) { e.preventDefault(); a.nudgeSelected(...arrows[e.key]); return; }
      }
      if (e.key === '+' || e.key === '=') { a.zoomBy(1.25); return; }
      if (e.key === '-' || e.key === '_') { a.zoomBy(0.8); return; }
      if (e.key === '0') { a.fitView(); return; }

      const picked = TOOLS.find((x) => x.key === key);
      if (picked) a.chooseTool(picked.id);
    };
    const onKeyUp = (e) => {
      if (e.key !== ' ' || !spaceRef.current) return;
      e.preventDefault();
      spaceRef.current = false;
      setSpaceDown(false);
    };
    const onBlur = () => { spaceRef.current = false; setSpaceDown(false); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Wheel: scroll pans, Ctrl/Cmd + wheel (and trackpad pinch) zooms. Needs a non-passive listener.
  const missing = status === 'missing';
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) actions.current.zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else setView({ ...viewRef.current, x: viewRef.current.x - e.deltaX, y: viewRef.current.y - e.deltaY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [missing, setView]);

  if (missing) {
    return (
      <div className="center-note">
        <h1>Board not found</h1>
        <p>There’s no board with the code “{code}”. Check the code and try again.</p>
        <Link className="btn primary" to="/rooms">Back to your boards</Link>
      </div>
    );
  }

  const selectedList = shapes.filter((s) => selected.includes(s.id));
  const showFontSizes = tool === 'text' || (hasSelection && selectedList.every((s) => s.type === 'text'));
  const isCustomColor = !COLORS.includes(color);
  const canvasClass = `tool-${tool}${spaceDown || tool === 'pan' ? ' can-pan' : ''}${panning ? ' panning' : ''}`;

  return (
    <div className={`board-page${dockOpen ? ' docked' : ''}`}>
      <header className="board-top">
        <Link to="/rooms" className="icon-btn" aria-label="Back to your boards"><ArrowLeft size={20} /></Link>
        <div className="board-title">
          <strong>{room?.name ?? 'Loading…'}</strong>
          <span>Code {code}</span>
        </div>
        <div className="top-actions">
          <span className={`status ${status}`} role="status">{STATUS_TEXT[status]}</span>
          <span className="people" title="People on this board"><Users size={16} /> {people}</span>
          <button className="btn ghost has-badge" aria-pressed={dockOpen} onClick={toggleChat}>
            <MessageSquare size={16} /> <span className="label">Chat</span>
            {unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{unread > 9 ? '9+' : unread}</span>}
          </button>
          <button className="btn ghost" aria-pressed={call.active} disabled={status !== 'live' && !call.active} onClick={startCall}>
            <Video size={16} /> <span className="label">{call.active ? 'In call' : 'Call'}</span>
          </button>
          <button className="btn ghost" onClick={copyLink}>
            <Link2 size={16} /> <span className="label">{copied ? 'Link copied' : 'Copy invite link'}</span>
          </button>
        </div>
      </header>

      <aside
        className="tools"
        role="toolbar"
        aria-label="Drawing tools"
        onMouseDown={(e) => { if (e.target instanceof HTMLElement && e.target.closest('button')) e.preventDefault(); }} // keep focus off the buttons so Space still pans
      >
        {TOOLS.map(({ id, label, key, Icon }) => (
          <button key={id} className="tool" aria-pressed={tool === id} aria-label={label}
            title={`${label} (${key.toUpperCase()})`} onClick={() => chooseTool(id)}>
            <Icon size={20} />
          </button>
        ))}
        <hr />
        {COLORS.map((c) => (
          <button key={c} className="swatch" style={{ background: c }} aria-pressed={color === c}
            aria-label={`Color ${c}`} onClick={() => pickColor(c)} />
        ))}
        <label className={`swatch custom${isCustomColor ? ' on' : ''}`} title="Custom color" style={isCustomColor ? { '--picked': color } : undefined}>
          <input type="color" value={color} aria-label="Custom color" onChange={(e) => pickCustomColor(e.target.value)} />
        </label>
        <hr />
        {showFontSizes
          ? FONT_SIZES.map(({ label, size }) => (
              <button key={size} className="size font" aria-pressed={fontSize === size} aria-label={`Text size ${label}`}
                title={`Text size ${label}`} onClick={() => pickFontSize(size)}>
                <span style={{ fontSize: 10 + size / 4 }}>A</span>
              </button>
            ))
          : WIDTHS.map((w) => (
              <button key={w} className="size" aria-pressed={width === w} aria-label={`Line width ${w}`} onClick={() => pickWidth(w)}>
                <i style={{ height: w }} />
              </button>
            ))}
        <button className="tool" aria-pressed={fill} aria-label="Fill shapes" title="Fill rectangles, ellipses, diamonds and triangles" onClick={toggleFill}>
          <PaintBucket size={20} />
        </button>
        <button className="tool" aria-pressed={dash} aria-label="Dashed lines" title="Dashed outlines and lines" onClick={toggleDash}>
          <Ellipsis size={20} />
        </button>
        <hr />
        <button className="tool" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!hist.undo} onClick={undo}><Undo2 size={20} /></button>
        <button className="tool" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!hist.redo} onClick={redo}><Redo2 size={20} /></button>
        <button className="tool" aria-label="Download as PNG" title="Download as PNG" onClick={download}><Download size={20} /></button>
        {isOwner && (
          <button className="tool" aria-label="Clear board" title="Clear board" onClick={clearBoard}><Trash2 size={20} /></button>
        )}
      </aside>

      <main className="stage" ref={stageRef}>
        <canvas
          ref={canvasRef}
          width={W * SCALE}
          height={H * SCALE}
          className={canvasClass}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}
          onDoubleClick={onDoubleClick}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onContextMenu={(e) => e.preventDefault()}
        />

        {hasSelection && (
          <div className="sel-bar" role="toolbar" aria-label="Selected shapes">
            <span>{selected.length} selected</span>
            <button className="vbtn" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={duplicate}><Copy size={16} /></button>
            <button className="vbtn" title="Bring to front (])" aria-label="Bring to front" onClick={bringToFront}><BringToFront size={16} /></button>
            <button className="vbtn danger" title="Delete (Del)" aria-label="Delete" onClick={deleteSelected}><Trash2 size={16} /></button>
          </div>
        )}

        <div className="view-bar" role="group" aria-label="View">
          <button className="vbtn" title="Zoom out (−)" aria-label="Zoom out" onClick={() => zoomBy(0.8)}><ZoomOut size={16} /></button>
          <button className="vbtn zoom" title="Reset zoom (0)" aria-label="Reset zoom" onClick={fitView}>{Math.round(view.z * 100)}%</button>
          <button className="vbtn" title="Zoom in (+)" aria-label="Zoom in" onClick={() => zoomBy(1.25)}><ZoomIn size={16} /></button>
          <button className="vbtn" title="Fit board (0)" aria-label="Fit board" onClick={fitView}><Maximize size={16} /></button>
          <span className="vsep" />
          <button className="vbtn" aria-pressed={grid} title="Grid and snapping" aria-label="Grid and snapping" onClick={() => setGrid((g) => !g)}><Grid3x3 size={16} /></button>
          <button className="vbtn" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => setHelpOpen(true)}><Keyboard size={16} /></button>
        </div>
      </main>

      {dockOpen && (
        <aside className="dock" aria-label="Call and chat">
          <CallPanel call={call} name={user?.name ?? 'You'} />
          <Chat messages={messages} selfId={user?.id} onSend={sendChat} />
        </aside>
      )}

      {editor && canvasRef.current && (() => {
        const r = canvasRef.current.getBoundingClientRect();
        const k = r.width / W;
        const b = textBounds({ ...editor, text: editor.text || ' ' });
        return (
          <textarea
            ref={textRef}
            className="text-editor"
            value={editor.text}
            placeholder="Type…"
            wrap="off"
            spellCheck={false}
            aria-label="Text on the board"
            maxLength={500}
            onChange={(e) => changeEditor({ text: e.target.value })}
            onBlur={commitEditor}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitEditor(); }
            }}
            style={{
              left: r.left + editor.x * k,
              top: r.top + editor.y * k,
              width: Math.max(b.w + editor.size * 1.2, 90) * k,
              height: Math.max(b.h, editor.size * LINE_HEIGHT) * k,
              fontSize: editor.size * k,
              lineHeight: LINE_HEIGHT,
              fontFamily: FONT,
              color: editor.color,
            }}
          />
        );
      })()}

      {helpOpen && (
        <div className="help-backdrop" onClick={() => setHelpOpen(false)}>
          <div className="help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
            <div className="help-head">
              <h2>Shortcuts and tips</h2>
              <button className="icon-btn" aria-label="Close" autoFocus onClick={() => setHelpOpen(false)}><X size={18} /></button>
            </div>
            <dl>
              {SHORTCUTS.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  );
}