import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';

const time = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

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
      <div className="chat-msgs" role="log" aria-live="polite">
        {messages.length === 0 && <p className="chat-empty">No messages yet. Say hi.</p>}
        {messages.map((m) => (
          <p key={m.id} className={`msg${m.userId === selfId ? ' me' : ''}`}>
            <b>{m.userId === selfId ? 'You' : m.name}</b><time>{time(m.at)}</time>
            <span>{m.text}</span>
          </p>
        ))}
        <div ref={endRef} />
      </div>
      <form className="chat-form" onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message the board" maxLength={1000} aria-label="Message" />
        <button className="btn primary" aria-label="Send" disabled={!text.trim()}><Send size={16} /></button>
      </form>
    </section>
  );
}
