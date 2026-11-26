import { useCallback, useEffect, useRef, useState } from 'react';

// Video calls are peer-to-peer (WebRTC mesh). The board's WebSocket only relays setup messages.
// A TURN server is optional; add one if people on strict networks can't connect.
const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
const { VITE_TURN_URL, VITE_TURN_USERNAME, VITE_TURN_CREDENTIAL } = import.meta.env;
if (VITE_TURN_URL) {
  iceServers.push({ urls: VITE_TURN_URL.split(','), username: VITE_TURN_USERNAME, credential: VITE_TURN_CREDENTIAL });
}
const ICE = { iceServers };

export function useCall(send) {
  const [active, setActive] = useState(false);
  const [local, setLocal] = useState(null);
  const [peers, setPeers] = useState({}); // peerId -> { name, stream }
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');

  const activeRef = useRef(false);
  const streamRef = useRef(null);
  const screenRef = useRef(null); // screen-share track while sharing
  const pcs = useRef({});
  const queued = useRef({}); // ICE candidates that arrived before the remote description

  const closePeer = useCallback((id) => {
    pcs.current[id]?.close();
    delete pcs.current[id];
    delete queued.current[id];
    setPeers((p) => {
      if (!(id in p)) return p;
      const next = { ...p };
      delete next[id];
      return next;
    });
  }, []);

  const closeAllPeers = useCallback(() => {
    Object.values(pcs.current).forEach((pc) => pc.close());
    pcs.current = {};
    queued.current = {};
    setPeers({});
  }, []);

  const makePc = useCallback((id, name) => {
    const stream = streamRef.current;
    const pc = new RTCPeerConnection(ICE);
    // Always negotiate audio + video. With no camera or mic we still receive, and can send later (screen share).
    [['audio', stream.getAudioTracks()[0]], ['video', screenRef.current || stream.getVideoTracks()[0]]].forEach(
      ([kind, track]) => (track ? pc.addTrack(track, stream) : pc.addTransceiver(kind, { direction: 'sendrecv' }))
    );
    pc.onicecandidate = (e) => e.candidate && send({ type: 'signal', to: id, data: { candidate: e.candidate } });
    pc.ontrack = (e) => {
      const s = e.streams[0];
      if (s) setPeers((p) => ({ ...p, [id]: { name: p[id]?.name ?? name, stream: s } }));
    };
    pcs.current[id] = pc;
    setPeers((p) => ({ ...p, [id]: p[id] ?? { name, stream: null } }));
    return pc;
  }, [send]);

  const teardown = useCallback(() => {
    activeRef.current = false;
    closeAllPeers();
    screenRef.current?.stop();
    screenRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLocal(null);
    setActive(false);
    setSharing(false);
  }, [closeAllPeers]);

  useEffect(() => teardown, [teardown]); // leaving the page ends the call

  const start = useCallback(async () => {
    if (activeRef.current) return;
    activeRef.current = true;
    setActive(true);
    setError('');

    let stream;
    let note = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        note = 'Camera unavailable. Joined with audio only.';
      } catch {
        stream = new MediaStream(); // join without camera or mic: you can still see and hear everyone
        note = 'No camera or microphone available. You can still see and hear everyone.';
      }
    }
    if (!activeRef.current) return stream.getTracks().forEach((t) => t.stop()); // left while the permission prompt was open

    streamRef.current = stream;
    setLocal(stream);
    setMicOn(stream.getAudioTracks().length > 0);
    setCamOn(stream.getVideoTracks().length > 0);
    if (!send({ type: 'call_join' })) {
      teardown();
      setError('Not connected to the board. Try again in a moment.');
      return;
    }
    setError(note);
  }, [send, teardown]);

  const stop = useCallback((notify = true) => {
    if (notify && activeRef.current) send({ type: 'call_leave' });
    teardown();
  }, [send, teardown]);

  const toggleTrack = (kind, set) => {
    const track = (kind === 'audio' ? streamRef.current?.getAudioTracks() : streamRef.current?.getVideoTracks())?.[0];
    if (!track) return;
    track.enabled = !track.enabled;
    set(track.enabled);
  };
  const toggleMic = useCallback(() => toggleTrack('audio', setMicOn), []);
  const toggleCam = useCallback(() => toggleTrack('video', setCamOn), []);

  const swapVideo = (track) =>
    Object.values(pcs.current).forEach((pc) => {
      const t = pc.getTransceivers().find((x) => x.receiver.track.kind === 'video');
      t?.sender.replaceTrack(track).catch(() => {});
    });

  const stopShare = useCallback(() => {
    screenRef.current = null;
    swapVideo(streamRef.current?.getVideoTracks()[0] ?? null);
    setSharing(false);
  }, []);

  const toggleShare = useCallback(async () => {
    if (screenRef.current) {
      screenRef.current.stop();
      return stopShare();
    }
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = screen.getVideoTracks()[0];
      track.onended = () => screenRef.current === track && stopShare(); // browser's own "Stop sharing" button
      screenRef.current = track;
      swapVideo(track);
      setSharing(true);
    } catch { /* cancelled */ }
  }, [stopShare]);

  // ---- messages from the board's WebSocket ----
  const onMessage = useCallback(async (m) => {
    if (!activeRef.current) return;
    try {
      if (m.type === 'call_peers') {
        for (const p of m.peers) {
          const pc = makePc(p.id, p.name);
          await pc.setLocalDescription(await pc.createOffer());
          send({ type: 'signal', to: p.id, data: { sdp: pc.localDescription } });
        }
      } else if (m.type === 'signal') {
        const { from, name, data } = m;
        const pc = pcs.current[from] || makePc(from, name);
        if (data.sdp) {
          await pc.setRemoteDescription(data.sdp);
          for (const c of queued.current[from] ?? []) await pc.addIceCandidate(c).catch(() => {});
          delete queued.current[from];
          if (data.sdp.type === 'offer') {
            await pc.setLocalDescription(await pc.createAnswer());
            send({ type: 'signal', to: from, data: { sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
          else (queued.current[from] ||= []).push(data.candidate);
        }
      } else if (m.type === 'call_peer_left') {
        closePeer(m.id);
      }
    } catch (err) {
      console.error('call error:', err);
    }
  }, [makePc, closePeer, send]);

  // The board socket dropped: peers are gone, but keep the camera so we can rejoin on reconnect.
  const onSocketLost = closeAllPeers;
  const onSocketReady = useCallback(() => {
    if (activeRef.current && streamRef.current) send({ type: 'call_join' });
  }, [send]);

  return {
    active, local, peers, micOn, camOn, sharing, error,
    hasMic: !!local?.getAudioTracks().length,
    hasCam: !!local?.getVideoTracks().length,
    canShare: !!navigator.mediaDevices?.getDisplayMedia,
    start, stop, toggleMic, toggleCam, toggleShare, onMessage, onSocketLost, onSocketReady,
  };
}
