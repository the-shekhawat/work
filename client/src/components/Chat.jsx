import { useEffect, useRef, useState } from 'react';
import { ArrowUp, MessageCircle } from 'lucide-react';

const time = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const GROUP_MS = 5 * 60 * 1000;

export default function Chat({ messages, selfId, onSend }) {
  const [text, setText] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  function submit(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (onSend(t)) setText('');
  }

  return (
    <section className="chat" aria-label="Chat">
      <header className="chat-head">
        <span>Chat</span>
        {messages.length > 0 && <em>{messages.length}</em>}
      </header>

      <div className="chat-msgs" role="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="chat-empty">
            <span aria-hidden="true"><MessageCircle size={20} /></span>
            <b>No messages yet</b>
            <p>Say hi, or drop a link for everyone on the board.</p>
          </div>
        )}
        {messages.map((m, i) => {
          const mine = m.userId === selfId;
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const first = !prev || prev.userId !== m.userId || m.at - prev.at > GROUP_MS;
          const last = !next || next.userId !== m.userId || next.at - m.at > GROUP_MS;
          return (
            <div key={m.id} className={`msg${mine ? ' me' : ''}${first ? ' first' : ''}${last ? ' last' : ''}`}>
              <div className="m-col">
                {first && !mine && <b className="m-name">{m.name}</b>}
                <p className="m-bubble">{m.text}</p>
                {last && <time className="m-time">{time(m.at)}</time>}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <form className="chat-form" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the board" maxLength={1000} aria-label="Message" />
        <button className="chat-send" aria-label="Send" disabled={!text.trim()}><ArrowUp size={18} strokeWidth={2.5} /></button>
      </form>
    </section>
  );
}