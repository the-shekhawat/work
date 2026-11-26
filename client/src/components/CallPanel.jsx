import { useEffect, useRef } from 'react';
import { Mic, MicOff, MonitorUp, PhoneOff, Video, VideoOff } from 'lucide-react';

function Tile({ stream, name, me }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream ?? null;
  }, [stream]);
  const hasVideo = !!stream && stream.getVideoTracks().length > 0;
  return (
    <div className="tile">
      {!hasVideo && <div className="avatar" aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</div>}
      {stream && <video ref={ref} autoPlay playsInline muted={me} />}
      <span className="tag">{me ? `${name} (you)` : name}</span>
    </div>
  );
}

export default function CallPanel({ call, name }) {
  if (!call.active) {
    return (
      <section className="call idle">
        <p>Talk while you draw. Video goes directly between browsers.</p>
        <button className="btn primary" onClick={call.start}><Video size={16} /> Join call</button>
      </section>
    );
  }

  const others = Object.entries(call.peers);
  return (
    <section className="call" aria-label="Video call">
      <div className={`call-grid${others.length === 0 ? ' one' : ''}`}>
        <Tile stream={call.local} name={name} me />
        {others.map(([id, p]) => <Tile key={id} stream={p.stream} name={p.name} />)}
      </div>
      {call.error && <p className="call-note">{call.error}</p>}
      <div className="call-bar">
        <button className={`tool${call.micOn ? '' : ' off'}`} disabled={!call.hasMic} onClick={call.toggleMic}
          aria-label={call.micOn ? 'Mute microphone' : 'Unmute microphone'} title={call.micOn ? 'Mute' : 'Unmute'}>
          {call.micOn ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <button className={`tool${call.camOn ? '' : ' off'}`} disabled={!call.hasCam} onClick={call.toggleCam}
          aria-label={call.camOn ? 'Turn camera off' : 'Turn camera on'} title={call.camOn ? 'Stop video' : 'Start video'}>
          {call.camOn ? <Video size={20} /> : <VideoOff size={20} />}
        </button>
        {call.canShare && (
          <button className="tool" aria-pressed={call.sharing} onClick={call.toggleShare}
            aria-label={call.sharing ? 'Stop sharing screen' : 'Share screen'} title={call.sharing ? 'Stop sharing' : 'Share screen'}>
            <MonitorUp size={20} />
          </button>
        )}
        <button className="tool leave" onClick={() => call.stop()} aria-label="Leave call" title="Leave call">
          <PhoneOff size={20} />
        </button>
      </div>
    </section>
  );
}
