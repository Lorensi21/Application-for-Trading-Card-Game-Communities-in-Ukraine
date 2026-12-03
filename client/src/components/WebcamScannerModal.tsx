import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { currentMessages, useI18n } from '../i18n';
import { labelize, percent, printingLine, uah } from '../lib/format';
import { CONDITIONS, type ApiSuccess, type CardCondition, type ScanMatch, type ScanResult } from '../types';
import { CardFace } from './CardFace';

const CARD_ASPECT = 2.5 / 3.5;
const OUTPUT_WIDTH = 600;
const OUTPUT_HEIGHT = 840;
const JPEG_QUALITY = 0.85;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

type Rect = { left: number; top: number; width: number; height: number };

/** Maps the on-screen alignment frame back to video pixels, accounting for `object-cover` scaling. */
function videoCropRect(video: HTMLVideoElement, frame: DOMRect, guide: DOMRect): Rect {
  const scale = Math.max(frame.width / video.videoWidth, frame.height / video.videoHeight);
  const offsetX = (video.videoWidth * scale - frame.width) / 2;
  const offsetY = (video.videoHeight * scale - frame.height) / 2;
  const left = Math.max(0, Math.min(video.videoWidth - 1, (guide.left - frame.left + offsetX) / scale));
  const top = Math.max(0, Math.min(video.videoHeight - 1, (guide.top - frame.top + offsetY) / scale));
  return {
    left,
    top,
    width: Math.max(1, Math.min(video.videoWidth - left, guide.width / scale)),
    height: Math.max(1, Math.min(video.videoHeight - top, guide.height / scale)),
  };
}

/** Largest centered 2.5:3.5 rectangle inside an uploaded photo. */
function centeredCardRect(width: number, height: number): Rect {
  const cropWidth = Math.min(width, height * CARD_ASPECT);
  const cropHeight = cropWidth / CARD_ASPECT;
  return { left: (width - cropWidth) / 2, top: (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

/** Crops to the card rectangle on an offscreen canvas, resizes to 600x840, and exports JPEG at 0.85. */
async function cropToJpeg(source: CanvasImageSource, rect: Rect): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = OUTPUT_WIDTH;
  canvas.height = OUTPUT_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(currentMessages().scanner.cannotProcess);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, rect.left, rect.top, rect.width, rect.height, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error(currentMessages().scanner.cannotPrepare);
  return blob;
}

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  const t = currentMessages().scanner;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return t.cameraBlocked;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return t.cameraNotFound;
    case 'NotReadableError':
    case 'TrackStartError':
      return t.cameraBusy;
    default:
      return t.cameraGeneric;
  }
}

export function WebcamScannerModal({ onClose }: { onClose?: () => void }) {
  const { user, refresh } = useAuth();
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const canAddToPortfolio = user?.roleType === 'RegisteredUser';

  useEffect(() => {
    api.get<ApiSuccess<{ scansLeft: number }>>('/api/scanner/quota')
      .then((response) => setLeft(response.data.data.scansLeft))
      .catch(() => undefined);
  }, [user]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setLive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const startCamera = useCallback(
    async (next?: { deviceId?: string; facing?: 'environment' | 'user' }) => {
      setError('');
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(currentMessages().scanner.cameraUnsupported);
        return;
      }
      stopCamera();
      const wantedDevice = next?.deviceId ?? deviceId;
      const wantedFacing = next?.facing ?? facing;
      const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: wantedDevice ? { deviceId: { exact: wantedDevice }, ...size } : { facingMode: { ideal: wantedFacing }, ...size },
            audio: false,
          });
        } catch (first) {
          if (!(first instanceof DOMException) || first.name !== 'OverconstrainedError') throw first;
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        setLive(true);
        const track = stream.getVideoTracks()[0];
        const activeId = track?.getSettings().deviceId ?? '';
        if (activeId) setDeviceId(activeId);
        const settingsFacing = track?.getSettings().facingMode;
        if (settingsFacing === 'user' || settingsFacing === 'environment') setFacing(settingsFacing);
        // Labels and the full list only exist after permission has been granted.
        setDevices((await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput'));
      } catch (cameraError) {
        setError(cameraProblem(cameraError));
      }
    },
    [deviceId, facing, stopCamera],
  );

  function switchCamera() {
    if (devices.length > 1) {
      const index = devices.findIndex((device) => device.deviceId === deviceId);
      const nextDevice = devices[(index + 1) % devices.length];
      setDeviceId(nextDevice.deviceId);
      void startCamera({ deviceId: nextDevice.deviceId });
      return;
    }
    const nextFacing = facing === 'environment' ? 'user' : 'environment';
    setFacing(nextFacing);
    setDeviceId('');
    void startCamera({ deviceId: '', facing: nextFacing });
  }

  async function scanBlob(blob: Blob) {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const form = new FormData();
      form.append('image', blob, 'scan.jpg');
      const response = await api.post<ApiSuccess<ScanResult>>('/api/scanner/scan', form);
      setResult(response.data.data);
      setLeft(response.data.data.scansLeft);
    } catch (scanError) {
      setError(errorMessage(scanError));
    } finally {
      setBusy(false);
    }
  }

  async function captureAndScan() {
    const video = videoRef.current;
    const frame = frameRef.current;
    const guide = guideRef.current;
    if (!live || !video || !video.videoWidth || !frame || !guide) {
      setError(t.scanner.startFirst);
      return;
    }
    try {
      const rect = videoCropRect(video, frame.getBoundingClientRect(), guide.getBoundingClientRect());
      await scanBlob(await cropToJpeg(video, rect));
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : t.scanner.captureFailed);
    }
  }

  async function scanFile(file: File | undefined) {
    if (!file) return;
    setError('');
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError(t.scanner.fileType);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError(t.scanner.fileSize);
      return;
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        await scanBlob(await cropToJpeg(bitmap, centeredCardRect(bitmap.width, bitmap.height)));
      } finally {
        bitmap.close();
      }
    } catch {
      setError(t.scanner.fileUnreadable);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <section className="rounded-3xl border border-[#1c1915]/10 bg-white/80 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.scanner.eyebrow}</p>
          <h2 className="display text-3xl">{t.scanner.title}</h2>
          <p className="mt-2 max-w-xl text-sm text-[#5c534b]">
            {t.scanner.intro}
          </p>
        </div>
        {onClose ? <button type="button" className="text-sm underline" onClick={onClose}>{t.common.close}</button> : null}
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div>
          <div ref={frameRef} className="relative mx-auto aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#1c1915]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
              style={{ transform: facing === 'user' ? 'scaleX(-1)' : undefined }}
            />
            {!live ? (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-[#f4efe6]/80">
                {t.scanner.idle}
              </div>
            ) : null}
            <div
              ref={guideRef}
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[88%] -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-[#f4efe6]"
              style={{ aspectRatio: '2.5 / 3.5', boxShadow: '0 0 0 9999px rgba(28, 25, 21, 0.5)' }}
            />
            {busy ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#1c1915]/65 text-[#f4efe6]" role="status" aria-live="polite">
                <span className="h-9 w-9 animate-spin rounded-full border-4 border-[#f4efe6]/30 border-t-[#f4efe6]" />
                <span className="text-sm">{t.scanner.reading}</span>
              </div>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {live ? (
              <button type="button" className="rounded-full border border-[#1c1915]/20 px-4 py-2 text-sm" onClick={stopCamera}>{t.scanner.stopCamera}</button>
            ) : (
              <button type="button" className="rounded-full bg-[#1c1915] px-4 py-2 text-sm text-white" onClick={() => void startCamera()}>{t.scanner.startCamera}</button>
            )}
            <button
              type="button"
              className="rounded-full border border-[#1c1915]/20 px-4 py-2 text-sm disabled:opacity-40"
              disabled={!live}
              onClick={switchCamera}
            >
              {devices.length > 1 ? t.scanner.switchCamera : facing === 'environment' ? t.scanner.frontCamera : t.scanner.rearCamera}
            </button>
            <button type="button" className="rounded-full bg-[#9a6b2f] px-4 py-2 text-sm text-white disabled:opacity-50" disabled={busy || !live} onClick={() => void captureAndScan()}>
              {busy ? t.scanner.scanning : t.scanner.capture}
            </button>
            <button type="button" className="rounded-full border border-[#9a6b2f] px-4 py-2 text-sm text-[#7a521f] disabled:opacity-50" disabled={busy} onClick={() => fileRef.current?.click()}>
              {t.scanner.upload}
            </button>
            <input ref={fileRef} type="file" accept={ACCEPTED_TYPES.join(',')} className="hidden" onChange={(event) => void scanFile(event.target.files?.[0])} />
          </div>
          {left !== null ? <p className="mt-2 text-sm font-medium">{t.scanner.scansLeft(left)}</p> : null}
          {error ? <p className="mt-3 rounded-2xl bg-[#9c3d2f]/10 px-3 py-2 text-sm text-[#9c3d2f]" role="alert">{error}</p> : null}
        </div>

        <div>
          {result ? (
            <ScanResults result={result} canAddToPortfolio={canAddToPortfolio} onAdded={refresh} />
          ) : (
            <div className="rounded-2xl border border-dashed border-[#1c1915]/20 p-6 text-sm text-[#6d645b]">
              {t.scanner.placeholder}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function ScanResults({
  result,
  canAddToPortfolio,
  onAdded,
}: {
  result: ScanResult;
  canAddToPortfolio: boolean;
  onAdded: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <div>
      {result.matches.length === 0 ? (
        <p className="rounded-2xl bg-[#efe6d6] p-4 text-sm text-[#5c534b]">
          {t.scanner.noMatch}
        </p>
      ) : (
        <ol className="space-y-3">
          {result.matches.map((match, index) => (
            <MatchCard key={match.card.cardId} match={match} rank={index + 1} canAdd={canAddToPortfolio} onAdded={onAdded} />
          ))}
        </ol>
      )}
    </div>
  );
}

function MatchCard({ match, rank, canAdd, onAdded }: { match: ScanMatch; rank: number; canAdd: boolean; onAdded: () => Promise<void> }) {
  const { card } = match;
  const { t } = useI18n();
  const [condition, setCondition] = useState<CardCondition>('Mint');
  const [graded, setGraded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const score = Math.round(match.matchConfidence * 100);

  async function add() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.post<ApiSuccess<unknown>>('/api/portfolio/items', { cardId: card.cardId, condition, isGraded: graded });
      setNotice(t.scanner.addedNotice);
      await onAdded();
    } catch (addError) {
      setError(errorMessage(addError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`rounded-2xl border p-3 ${rank === 1 && match.confident ? 'border-[#1d6b58]/40 bg-white' : 'border-[#1c1915]/10 bg-white/70'}`}>
      <div className="flex gap-3">
        <div className="w-20 shrink-0"><CardFace src={card.baseImageUrl} alt={card.cardName} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link to={`/catalog/${card.cardId}`} className="font-medium underline-offset-2 hover:underline">{card.cardName}</Link>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${match.confident ? 'bg-[#1d6b58]/15 text-[#1d6b58]' : 'bg-[#9a6b2f]/15 text-[#7a521f]'}`}>
              {rank === 1 && match.confident ? t.scanner.bestMatch : ''}{score}%
            </span>
          </div>
          <p className="text-xs text-[#6d645b]">{printingLine(card)}</p>
          <p className="mt-1 text-sm">
            {uah(card.latestPriceUAH)}{' '}
            <span className={card.priceChangePercent != null && card.priceChangePercent < 0 ? 'text-[#9c3d2f]' : 'text-[#1d6b58]'}>{percent(card.priceChangePercent)}</span>
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#1c1915]/10" aria-hidden="true">
            <div className={`h-full ${match.confident ? 'bg-[#1d6b58]' : 'bg-[#9a6b2f]'}`} style={{ width: `${score}%` }} />
          </div>
        </div>
      </div>
      {canAdd ? (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <label className="text-xs">
            {t.common.condition}
            <select className="mt-1 block rounded-xl border border-[#1c1915]/15 bg-white px-2 py-1.5 text-sm" value={condition} onChange={(event) => setCondition(event.target.value as CardCondition)}>
              {CONDITIONS.map((item) => <option key={item} value={item}>{labelize(item)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-1.5 text-xs">
            <input type="checkbox" checked={graded} onChange={(event) => setGraded(event.target.checked)} />
            {t.common.gradedSlab}
          </label>
          <button type="submit" disabled={busy || Boolean(notice)} className="rounded-full bg-[#1d6b58] px-4 py-2 text-sm text-white disabled:opacity-50">
            {busy ? t.scanner.adding : notice ? t.scanner.addedButton : t.scanner.addButton}
          </button>
        </form>
      ) : null}
      {notice ? <p className="mt-2 text-xs text-[#1d6b58]">{notice} <Link className="underline" to="/portfolio">{t.scanner.openPortfolio}</Link></p> : null}
      {error ? <p className="mt-2 text-xs text-[#9c3d2f]" role="alert">{error}</p> : null}
    </li>
  );
}
