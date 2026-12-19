// In-app camera for wardrobe capture: framing guide, rapid multi-shot,
// thumbnail tray. Falls back to the system camera if live video isn't allowed.

import { useEffect, useRef, useState } from 'react';
import { Icon } from './kit';

export function CameraCapture({
  onDone,
  onCancel,
  onUnavailable,
}: {
  onDone: (files: File[]) => void;
  onCancel: () => void;
  onUnavailable: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [shots, setShots] = useState<{ file: File; url: string }[]>([]);
  const [flash, setFlash] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [canFlip, setCanFlip] = useState(false);

  useEffect(() => {
    let live = true,
      s: MediaStream | null = null;
    (async () => {
      try {
        s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false,
        });
        if (!live) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        setStream(s);
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
        const devs = await navigator.mediaDevices.enumerateDevices();
        setCanFlip(devs.filter((d) => d.kind === 'videoinput').length > 1);
      } catch {
        if (live) onUnavailable();
      }
    })();
    return () => {
      live = false;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    setFlash(true);
    setTimeout(() => setFlash(false), 140);
    navigator.vibrate?.(20);
    c.toBlob(
      (b) => {
        if (!b) return;
        const file = new File([b], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
        setShots((xs) => [...xs, { file, url: URL.createObjectURL(b) }]);
      },
      'image/jpeg',
      0.92,
    );
  };

  return (
    <div className="camera-full" role="dialog" aria-label="Camera">
      <video ref={video} playsInline muted className="camera-video" />
      <div className="camera-guide" aria-hidden="true">
        <span>Fit the whole piece inside the frame</span>
      </div>
      {flash && <div className="camera-flash" />}
      <div className="camera-top">
        <button
          className="btn sm light"
          onClick={() => {
            stream?.getTracks().forEach((t) => t.stop());
            onCancel();
          }}
        >
          Cancel
        </button>
        {canFlip && (
          <button
            className="btn sm light"
            onClick={() => setFacing(facing === 'environment' ? 'user' : 'environment')}
          >
            Flip
          </button>
        )}
      </div>
      <div className="camera-bottom">
        <div className="camera-tray">
          {shots.map((s, i) => (
            <button
              key={s.url}
              className="camera-thumb"
              onClick={() => setShots(shots.filter((_, j) => j !== i))}
              aria-label={`Remove photo ${i + 1}`}
            >
              <img src={s.url} alt="" />
              <span>×</span>
            </button>
          ))}
        </div>
        <div className="camera-controls">
          <span className="camera-count">
            {shots.length ? `${shots.length} photo${shots.length > 1 ? 's' : ''}` : 'One piece per photo'}
          </span>
          <button className="shutter" onClick={snap} aria-label="Take photo" disabled={!stream}>
            <i />
          </button>
          <button
            className="btn light sm"
            disabled={!shots.length}
            onClick={() => {
              stream?.getTracks().forEach((t) => t.stop());
              onDone(shots.map((s) => s.file));
            }}
          >
            {Icon.check} Done
          </button>
        </div>
      </div>
    </div>
  );
}
