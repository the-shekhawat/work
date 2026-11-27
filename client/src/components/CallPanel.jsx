import { useEffect, useRef } from 'react';
import { avatarVars, initial } from '../Avatar.js';
import { AlertCircle, Mic, MicOff, MonitorUp, PhoneOff, Users, Video, VideoOff } from 'lucide-react';

function Tile({ stream, name, me }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream ?? null;
  }, [stream]);
  const hasVideo = !!stream && stream.getVideoTracks().length > 0;
  return (
    <div className={`vtile${me ? ' me' : ''}`}>
      {!hasVideo && (
        <div className="vavatar" aria-hidden="true" style={avatarVars(name)}>
          <span>{initial(name)}</span>
        </div>
      )}
      {stream && <video ref={ref} autoPlay playsInline muted={me} />}
      <span className="vtag">{me ? `${name} · You` : name}</span>
    </div>
  );
}

export default function CallPanel({ call, name }) {
  if (!call.active) {
    return (
      <section className="cp idle">
        <span className="cp-icon" aria-hidden="true"><Video size={20} /></span>
        <div className="cp-copy">
          <h3>Talk while you draw</h3>
          <p>Video and audio go directly between browsers.</p>
        </div>
        <button className="cp-join" onClick={call.start}><Video size={16} /> Join call</button>
        <span className="cp-hint"><Users size={13} /> Up to 6 people</span>
      </section>
    );
  }

  const others = Object.entries(call.peers);
  const count = others.length + 1;
  return (
    <section className="cp live" aria-label="Video call">
      <header className="cp-head">
        <span className="cp-live"><b />In call</span>
        <span className="cp-count"><Users size={13} />{count}</span>
      </header>

      <div className={`cp-grid${others.length === 0 ? ' one' : ''}`}>
        <Tile stream={call.local} name={name} me />
        {others.map(([id, p]) => <Tile key={id} stream={p.stream} name={p.name} />)}
      </div>

      {call.error && <p className="cp-note"><AlertCircle size={14} />{call.error}</p>}

      <div className="cp-bar" role="toolbar" aria-label="Call controls">
        <button className={`cbtn${call.micOn ? '' : ' off'}`} disabled={!call.hasMic} onClick={call.toggleMic}
          aria-label={call.micOn ? 'Mute microphone' : 'Unmute microphone'} title={call.micOn ? 'Mute' : 'Unmute'}>
          {call.micOn ? <Mic size={19} /> : <MicOff size={19} />}
        </button>
        <button className={`cbtn${call.camOn ? '' : ' off'}`} disabled={!call.hasCam} onClick={call.toggleCam}
          aria-label={call.camOn ? 'Turn camera off' : 'Turn camera on'} title={call.camOn ? 'Stop video' : 'Start video'}>
          {call.camOn ? <Video size={19} /> : <VideoOff size={19} />}
        </button>
        {call.canShare && (
          <button className="cbtn" aria-pressed={call.sharing} onClick={call.toggleShare}
            aria-label={call.sharing ? 'Stop sharing screen' : 'Share screen'} title={call.sharing ? 'Stop sharing' : 'Share screen'}>
            <MonitorUp size={19} />
          </button>
        )}
        <span className="cp-sep" aria-hidden="true" />
        <button className="cbtn leave" onClick={() => call.stop()} aria-label="Leave call" title="Leave call">
          <PhoneOff size={19} />
        </button>
      </div>
    </section>
  );
}