import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, Circle, Download, Eraser, Highlighter, Link2, MessageSquare, Minus, Move, PaintBucket, Pencil, Square, Trash2, Type, Undo2, Users, Video } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { H, LINE_HEIGHT, W, drawShape, hitShape, moveShape, shapeBounds, textBounds, FONT } from '../draw.js';
import { useCall } from '../call/useCall.js';
import { createSocket } from '../transport.js';
import CallPanel from '../components/CallPanel.jsx';
import Chat from '../components/Chat.jsx';

const TOOLS = [
  { id: 'move', label: 'Select and move', key: 'v', Icon: Move },
  { id: 'pen', label: 'Pen', key: 'p', Icon: Pencil },
  { id: 'highlighter', label: 'Highlighter', key: 'h', Icon: Highlighter },
  { id: 'line', label: 'Line', key: 'l', Icon: Minus },
  { id: 'arrow', label: 'Arrow', key: 'a', Icon: ArrowUpRight },
  { id: 'rect', label: 'Rectangle', key: 'r', Icon: Square },
  { id: 'ellipse', label: 'Ellipse', key: 'o', Icon: Circle },
  { id: 'text', label: 'Text', key: 't', Icon: Type },
  { id: 'eraser', label: 'Eraser', key: 'e', Icon: Eraser },
];
const FONT_SIZES = [{ label: 'S', size: 20 }, { label: 'M', size: 32 }, { label: 'L', size: 56 }];
const FREEHAND = new Set(['pen', 'highlighter']);
const FILLABLE = new Set(['rect', 'ellipse']);
const COLORS = ['#17202b', '#e03131', '#2f9e44', '#1971c2', '#f08c00', '#9c36b5'];
const WIDTHS = [2, 4, 8];
const SCALE = Math.min(2, window.devicePixelRatio || 1); // sharper lines on retina screens
const STATUS_TEXT = { connecting: 'Connecting', live: 'Live', offline: 'Reconnecting' };

export default function Whiteboard() {
  const { code } = useParams();
  const { token, user, signOut } = useAuth();

  const canvasRef = useRef(null);
  const socketRef = useRef(null);
  const shapesRef = useRef([]);   // source of truth for event handlers (avoids stale state)
  const mineRef = useRef([]);     // my undoable actions, newest last: {k:'add', id} or {k:'update', id, prev}
  const editorRef = useRef(null); // the text box being typed in (mirrors `editor` state)
  const gesture = useRef(null);   // the stroke currently being drawn
  const toastTimer = useRef(null);

  const [shapes, setShapes] = useState([]);
  const [draft, setDraft] = useState(null);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [fill, setFill] = useState(false);
  const [fontSize, setFontSize] = useState(32);
  const [editor, setEditor] = useState(null); // {x, y, text, size, color, existing}
  const [selectedId, setSelectedId] = useState(null);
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

  const commit = useCallback((next) => {
    shapesRef.current = next;
    setShapes(next);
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
    mineRef.current = [];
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
          mineRef.current = mineRef.current.filter((a) => m.shapes.some((s) => s.id === a.id));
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
          mineRef.current = [];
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
      socketRef.current?.close();
      stopCall(false); // a call belongs to one board
    };
  }, [code, token, commit, showNotice, signOut, onCallMessage, onCallLost, onCallReady, stopCall]);

  const editing = !!editor;
  useEffect(() => {
    if (!editing) return;
    const el = textRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  // ---- rendering ----
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    const hidden = editor?.existing?.id; // the text being edited is shown by the editor instead
    shapes.forEach((s) => s.id !== hidden && drawShape(ctx, s));
    if (draft) drawShape(ctx, draft);

    const picked = tool === 'move' && shapes.find((s) => s.id === selectedId);
    if (picked) {
      const b = shapeBounds(picked);
      ctx.save();
      ctx.strokeStyle = '#1971c2';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
      ctx.restore();
    }
  }, [shapes, draft, status, editor, tool, selectedId]);

  // ---- drawing ----
  function point(e) {
    const r = canvasRef.current.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) * W) / r.width), Math.round(((e.clientY - r.top) * H) / r.height)];
  }

  function erase(x, y) {
    const hit = shapesRef.current.filter((s) => hitShape(s, x, y));
    if (!hit.length) return;
    const ids = new Set(hit.map((s) => s.id));
    commit(shapesRef.current.filter((s) => !ids.has(s.id)));
    ids.forEach((id) => send({ type: 'delete_shape', id }));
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
      } else if (text !== ed.existing.text) {
        const next = { ...ed.existing, text };
        replaceShape(next);
        mineRef.current.push({ k: 'update', id: next.id, prev: ed.existing });
        send({ type: 'update_shape', shape: next });
      }
    } else if (text.trim()) {
      const s = { id: crypto.randomUUID(), type: 'text', color: ed.color, width: 2, size: ed.size, x: ed.x, y: ed.y, text };
      commit([...shapesRef.current, s]);
      mineRef.current.push({ k: 'add', id: s.id });
      if (!send({ type: 'add_shape', shape: s })) showNotice('Connection lost. Your text was not saved.');
    }
  }

  function editText(shape) {
    setSelectedId(null);
    openEditor({ x: shape.x, y: shape.y, text: shape.text, size: shape.size, color: shape.color, existing: shape });
  }

  function onDoubleClick(e) {
    if (status !== 'live' || editorRef.current || (tool !== 'move' && tool !== 'text')) return;
    const [x, y] = point(e);
    const hit = topShapeAt(x, y, 'text');
    if (hit) editText(hit);
  }

  function onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (editorRef.current) return commitEditor(); // a click elsewhere finishes the text box
    if (status !== 'live') return showNotice('Reconnecting. Try again in a moment.');
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = point(e);

    if (tool === 'eraser') {
      gesture.current = { erase: true };
      erase(x, y);
      return;
    }
    if (tool === 'text') {
      // The box opens on release, so the click can't steal focus back from it.
      gesture.current = { text: { x, y, target: topShapeAt(x, y, 'text') } };
      return;
    }
    if (tool === 'move') {
      const hit = topShapeAt(x, y);
      setSelectedId(hit?.id ?? null);
      if (hit) gesture.current = { move: { orig: hit, sx: x, sy: y, latest: hit } };
      return;
    }

    const base = { id: crypto.randomUUID(), type: tool, color, width };
    let shape;
    if (FREEHAND.has(tool)) shape = { ...base, points: [[x, y]] };
    else shape = { ...base, x1: x, y1: y, x2: x, y2: y, ...(FILLABLE.has(tool) ? { fill } : {}) };
    gesture.current = { shape };
    setDraft(shape);
  }

  function onMove(e) {
    const g = gesture.current;
    if (!g) return;
    const [x, y] = point(e);
    if (g.erase) return erase(x, y);
    if (g.text) return;
    if (g.move) {
      const m = g.move;
      m.latest = moveShape(m.orig, x - m.sx, y - m.sy);
      replaceShape(m.latest);
      return;
    }

    const s = g.shape;
    if (FREEHAND.has(s.type)) {
      const last = s.points[s.points.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) < 2 || s.points.length >= 4000) return;
      s.points.push([x, y]);
      setDraft({ ...s });
    } else {
      g.shape = { ...s, x2: x, y2: y };
      setDraft(g.shape);
    }
  }

  function onUp() {
    const g = gesture.current;
    gesture.current = null;
    if (!g || g.erase) return;

    if (g.text) {
      const { x, y, target } = g.text;
      if (target) editText(target);
      else openEditor({ x, y, text: '', size: fontSize, color, existing: null });
      return;
    }
    if (g.move) {
      const { orig, latest } = g.move;
      if (latest !== orig) {
        mineRef.current.push({ k: 'update', id: orig.id, prev: orig });
        if (!send({ type: 'update_shape', shape: latest })) showNotice('Connection lost. The move was not saved.');
      }
      return;
    }

    setDraft(null);
    const s = g.shape;
    if (!FREEHAND.has(s.type) && s.x1 === s.x2 && s.y1 === s.y2) return; // ignore a click with no drag
    commit([...shapesRef.current, s]);
    mineRef.current.push({ k: 'add', id: s.id });
    if (!send({ type: 'add_shape', shape: s })) showNotice('Connection lost. Your last shape was not saved.');
  }

  // ---- actions ----
  const undo = useCallback(() => {
    while (mineRef.current.length) {
      const a = mineRef.current.pop();
      if (!shapesRef.current.some((s) => s.id === a.id)) continue; // someone erased it already
      if (a.k === 'add') {
        commit(shapesRef.current.filter((s) => s.id !== a.id));
        send({ type: 'delete_shape', id: a.id });
      } else {
        commit(shapesRef.current.map((s) => (s.id === a.id ? a.prev : s))); // put back where it was / how it read
        send({ type: 'update_shape', shape: a.prev });
      }
      return;
    }
  }, [commit, send]);

  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return; // typing, not a shortcut
      if (e.key === 'Escape') { setSelectedId(null); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && tool === 'move' && selectedId) {
        e.preventDefault();
        commit(shapesRef.current.filter((s) => s.id !== selectedId));
        send({ type: 'delete_shape', id: selectedId });
        setSelectedId(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const picked = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (picked) { setTool(picked.id); setSelectedId(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, tool, selectedId, commit, send]);

  function clearBoard() {
    if (!window.confirm('Clear the whole board for everyone? This can’t be undone.')) return;
    commit([]);
    mineRef.current = [];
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

  if (status === 'missing') {
    return (
      <div className="center-note">
        <h1>Board not found</h1>
        <p>There’s no board with the code “{code}”. Check the code and try again.</p>
        <Link className="btn primary" to="/rooms">Back to your boards</Link>
      </div>
    );
  }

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

      <aside className="tools" role="toolbar" aria-label="Drawing tools">
        {TOOLS.map(({ id, label, key, Icon }) => (
          <button key={id} className="tool" aria-pressed={tool === id} aria-label={label}
            title={`${label} (${key.toUpperCase()})`} onClick={() => { setTool(id); setSelectedId(null); }}>
            <Icon size={20} />
          </button>
        ))}
        <hr />
        {COLORS.map((c) => (
          <button key={c} className="swatch" style={{ background: c }} aria-pressed={color === c}
            aria-label={`Color ${c}`} onClick={() => { setColor(c); if (tool === 'eraser' || tool === 'move') setTool('pen'); }} />
        ))}
        <hr />
        {tool === 'text'
          ? FONT_SIZES.map(({ label, size }) => (
              <button key={size} className="size font" aria-pressed={fontSize === size} aria-label={`Text size ${label}`}
                title={`Text size ${label}`} onClick={() => setFontSize(size)}>
                <span style={{ fontSize: 10 + size / 4 }}>A</span>
              </button>
            ))
          : WIDTHS.map((w) => (
              <button key={w} className="size" aria-pressed={width === w} aria-label={`Line width ${w}`} onClick={() => setWidth(w)}>
                <i style={{ height: w }} />
              </button>
            ))}
        <button className="tool" aria-pressed={fill} aria-label="Fill shapes" title="Fill rectangles and ellipses" onClick={() => setFill((f) => !f)}>
          <PaintBucket size={20} />
        </button>
        <hr />
        <button className="tool" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={undo}><Undo2 size={20} /></button>
        <button className="tool" aria-label="Download as PNG" title="Download as PNG" onClick={download}><Download size={20} /></button>
        {isOwner && (
          <button className="tool" aria-label="Clear board" title="Clear board" onClick={clearBoard}><Trash2 size={20} /></button>
        )}
      </aside>

      <main className="stage">
        <canvas
          ref={canvasRef}
          width={W * SCALE}
          height={H * SCALE}
          className={`tool-${tool}`}
          onDoubleClick={onDoubleClick}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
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

      {notice && <div className="toast" role="status">{notice}</div>}
    </div>
  );
}
