import React, { useCallback, useEffect, useRef, useState } from 'react';
import { teamService } from '../../services/teamService';
import { codeFromLink, readCode } from '../../utils/deviceCode';
import { ModalShell } from '../requests/RequestDesignPrimitives';
import { Notice, useL } from './ui';

type Reader = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null;
// Loaded only when someone scans, so it does not slow the app down for anyone else
const loadReader = async (): Promise<Reader> => (await import('../../utils/vendor/jsqr.mjs')).default;

function readPicture(read: Reader, source: CanvasImageSource, w: number, h: number, max: number): string | null {
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return read(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data || null;
}

/** The picture is read on the phone itself and never sent anywhere. */
const Scanner: React.FC<{ onCode: (code: string) => void }> = ({ onCode }) => {
  const { L } = useL();
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<'starting' | 'on' | 'off'>('starting');
  const [note, setNote] = useState<'' | 'other' | 'none' | 'unreadable'>('');
  const done = useRef(onCode);
  done.current = onCode;

  useEffect(() => {
    let live = true;
    let timer = 0;
    let stream: MediaStream | null = null;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    (async () => {
      try {
        const loading = loadReader();
        loading.catch(() => {});
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const read = await loading;
        if (!live || !video.current) return stop();
        video.current.srcObject = stream;
        await video.current.play();
        if (!live) return;
        setCamera('on');
        const look = () => {
          const v = video.current;
          if (!live || !v) return;
          const text = v.videoWidth ? readPicture(read, v, v.videoWidth, v.videoHeight, 640) : null;
          const code = text ? codeFromLink(text, window.location.origin) : null;
          if (code) return done.current(code);
          if (text) setNote('other');
          timer = window.setTimeout(look, 180);
        };
        look();
      } catch (err) {
        console.warn('Camera:', err);
        stop();
        if (live) setCamera('off');
      }
    })();
    return () => { live = false; window.clearTimeout(timer); stop(); };
  }, []);

  const fromPhoto = async (file?: File) => {
    if (!file) return;
    setNote('');
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const text = readPicture(await loadReader(), img, img.naturalWidth, img.naturalHeight, 1400);
      const code = text ? codeFromLink(text, window.location.origin) : null;
      if (code) onCode(code); else setNote(text ? 'other' : 'none');
    } catch (err) {
      console.warn('Photo:', err);
      setNote('unreadable');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-base leading-relaxed">{L('On the computer, open the TeamFlow sign-in page and press Sign in with your phone. Then point your camera at the code.', 'على الكمبيوتر، افتح صفحة تسجيل الدخول في TeamFlow واضغط "الدخول بهاتفك"، ثم وجّه الكاميرا إلى الرمز.')}</p>
      {camera !== 'off' ? (
        <div className="relative rounded-3xl overflow-hidden bg-[#0d213b] aspect-square text-white grid place-items-center">
          <video ref={video} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
          {camera === 'starting' ? <i className="fa-solid fa-circle-notch fa-spin text-2xl" aria-hidden="true" /> : <span aria-hidden="true" className="relative w-3/5 h-3/5 rounded-3xl border-4 border-[#ffb52e]" />}
        </div>
      ) : (
        <>
          <Notice>{L('TeamFlow cannot use the camera. Allow it in the phone settings, or take a photo of the code instead.', 'لا يمكن لـ TeamFlow استخدام الكاميرا. اسمح بها من إعدادات الهاتف، أو التقط صورة للرمز.')}</Notice>
          <label className="pill navy w-full cursor-pointer focus-within:ring-4 focus-within:ring-[#ffb52e]">{L('Take a photo of the code', 'التقاط صورة للرمز')}<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = ''; }} /></label>
        </>
      )}
      <p role="status" className="text-base font-medium text-rose-800 empty:hidden">{note === 'other' ? L('That is not the code from the TeamFlow sign-in page.', 'هذا ليس رمز صفحة تسجيل الدخول في TeamFlow.')
        : note === 'none' ? L('No code found in the photo. Move closer and try again.', 'لم نجد رمزاً في الصورة. اقترب وحاول مرة أخرى.')
        : note === 'unreadable' ? L('The photo could not be read. Try again.', 'تعذرت قراءة الصورة. حاول مرة أخرى.') : null}</p>
    </div>
  );
};

const Question: React.FC<{ code: string; onClose: () => void; onAgain: () => void }> = ({ code, onClose, onAgain }) => {
  const { L, isRtl } = useL();
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'old' | 'no' | 'offline'>('ask');
  const from = readCode(code);
  let country = '';
  try { country = (from?.country && new Intl.DisplayNames([isRtl ? 'ar' : 'en'], { type: 'region' }).of(from.country)) || ''; } catch { /* older phones */ }
  const machine = from?.system === 'Mac' ? L('Mac computer', 'كمبيوتر Mac') : from?.system === 'Windows' ? L('Windows computer', 'كمبيوتر Windows') : from?.system || L('Computer', 'كمبيوتر');

  const yes = async () => {
    setState('busy');
    try {
      await teamService.approveDevice(code);
      setState('done');
    } catch (err: any) {
      console.warn('Computer sign-in:', err);
      setState(['EXPIRED', 'USED', 'INVALID_CODE', 'BAD_REQUEST'].includes(err?.code) ? 'old' : err?.code === 'FORBIDDEN' ? 'no' : 'offline');
    }
  };

  if (state === 'done') return (
    <div role="status" className="space-y-4">
      <p className="text-lg font-semibold">{L('Done. Your account is opening on the computer.', 'تم. حسابك يُفتح الآن على الكمبيوتر.')}</p>
      <p className="text-base">{L('If other people use that computer, sign out when you finish.', 'إذا كان غيرك يستخدم هذا الكمبيوتر فسجّل الخروج عند الانتهاء.')}</p>
      <button type="button" className="pill w-full" onClick={onClose}>{L('Close', 'إغلاق')}</button>
    </div>
  );
  if (state === 'old' || state === 'no') return (
    <div className="space-y-4">
      <Notice tone="error">{state === 'old' ? L('This code no longer works. Scan the one on the screen now.', 'لم يعد هذا الرمز صالحاً. امسح الرمز الظاهر على الشاشة الآن.') : L('This account cannot sign in this way. Use your password on the computer.', 'لا يمكن لهذا الحساب الدخول بهذه الطريقة. استخدم كلمة المرور على الكمبيوتر.')}</Notice>
      <button type="button" className="pill w-full" onClick={state === 'old' ? onAgain : onClose}>{state === 'old' ? L('Scan again', 'مسح مرة أخرى') : L('Close', 'إغلاق')}</button>
    </div>
  );
  return (
    <div className="space-y-5">
      <div className="rounded-3xl bg-[#ffe9d6] p-5 flex items-center gap-4">
        <span className="w-14 h-14 shrink-0 rounded-2xl bg-[#0d213b] text-white grid place-items-center text-xl"><i className="fa-solid fa-desktop" aria-hidden="true" /></span>
        <p className="min-w-0"><strong className="block text-lg font-semibold">{machine}</strong><span className="text-base">{[from?.browser, country].filter(Boolean).join(L(', ', '، '))}</span></p>
      </div>
      <p className="text-base leading-relaxed">{L('Press Yes only if this computer is in front of you. If someone sent you this code, press No: they would get into your account.', 'اضغط "نعم" فقط إذا كان هذا الكمبيوتر أمامك. إذا أرسل لك أحد هذا الرمز فاضغط "لا"، لأنه سيدخل إلى حسابك.')}</p>
      {state === 'offline' && <Notice tone="error">{L('That did not work. Check your connection and press Yes again.', 'لم ينجح ذلك. تحقق من الاتصال واضغط "نعم" مرة أخرى.')}</Notice>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="pill line !px-4" onClick={onClose}>{L('No', 'لا')}</button>
        <button type="button" className="pill teal !px-4" disabled={state === 'busy'} onClick={yes}>{L('Yes, sign in', 'نعم، سجّل الدخول')}</button>
      </div>
    </div>
  );
};

/** On the phone: scan the computer's code, then say yes or no. */
export const PhoneApproval: React.FC<{ code: string | null; onClose: () => void }> = ({ code: first, onClose }) => {
  const { L, dir } = useL();
  const [code, setCode] = useState(first);
  const again = useCallback(() => setCode(null), []);
  return (
    <ModalShell open onClose={onClose} maxWidthClass="max-w-md" zIndexClass="z-[250]" title={<h2 className="text-xl font-semibold text-[#0d213b]">{code ? L('Sign in on this computer?', 'تسجيل الدخول على هذا الكمبيوتر؟') : L('Sign in on a computer', 'تسجيل الدخول على كمبيوتر')}</h2>}>
      <div dir={dir} className="text-start text-[#0d213b]">
        {code ? <Question code={code} onClose={onClose} onAgain={again} /> : <Scanner onCode={setCode} />}
      </div>
    </ModalShell>
  );
};
