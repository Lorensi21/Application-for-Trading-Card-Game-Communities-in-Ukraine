import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';

export const MAX_PHOTOS = 4;

type Props = {
  files: File[];
  onChange: (files: File[]) => void;
  /** How many slots the official catalog image already uses. */
  reserved: number;
};

/** Upload existing photos or take new ones with the webcam; previews with remove buttons. */
export function PhotoPicker({ files, onChange, reserved }: Props) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const room = MAX_PHOTOS - reserved - files.length;
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function add(next: File[]) {
    onChange([...files, ...next].slice(0, MAX_PHOTOS - reserved));
  }

  return (
    <div className="mt-3 text-sm">
      <p>{t.photos.used(files.length + reserved, MAX_PHOTOS)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={room <= 0} className="rounded-full border border-[#1c1915]/20 bg-white px-4 py-2 disabled:opacity-40" onClick={() => inputRef.current?.click()}>
          {t.photos.upload}
        </button>
        <button type="button" disabled={room <= 0} className="rounded-full border border-[#1c1915]/20 bg-white px-4 py-2 disabled:opacity-40" onClick={() => setCameraOpen(true)}>
          {t.photos.take}
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            add([...(event.target.files ?? [])].slice(0, Math.max(room, 0)));
            event.target.value = '';
          }}
        />
      </div>
      {files.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.lastModified}-${index}`} className="relative">
              <img src={previews[index]} alt={t.photos.alt(index + 1)} className="h-24 w-[68px] rounded-xl object-cover" />
              <button type="button" aria-label={t.photos.removeAria} className="absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-[#1c1915] text-white" onClick={() => onChange(files.filter((_, i) => i !== index))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
      {cameraOpen ? <CameraCapture onCancel={() => setCameraOpen(false)} onCapture={(file) => { add([file]); setCameraOpen(false); }} /> : null}
    </div>
  );
}

function CameraCapture({ onCapture, onCancel }: { onCapture: (file: File) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().then(() => setReady(true));
        }
      })
      .catch(() => setError(t.photos.cameraUnavailable));
    if (!navigator.mediaDevices) setError(t.photos.cameraUnsupported);
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function snap() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
    }, 'image/jpeg', 0.88);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1915]/60 p-4">
      <div className="w-full max-w-lg rounded-3xl bg-[#f7f3ec] p-5">
        <h3 className="display text-2xl">{t.photos.takeTitle}</h3>
        <p className="text-sm text-[#5c534b]">{t.photos.takeHint}</p>
        {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : <video ref={videoRef} muted playsInline className="mt-3 w-full rounded-2xl bg-black" />}
        <div className="mt-3 flex gap-2">
          {!error ? <button type="button" disabled={!ready} className="rounded-full bg-[#1c1915] px-4 py-2 text-white disabled:opacity-40" onClick={snap}>{t.photos.capture}</button> : null}
          <button type="button" className="rounded-full px-4 py-2" onClick={onCancel}>{error ? t.common.close : t.common.cancel}</button>
        </div>
      </div>
    </div>
  );
}
