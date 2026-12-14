import { useEffect, useRef, useState } from 'react';
import { Bell, Camera, X } from 'lucide-react';
import {
  CATS,
  PACKAGES,
  PHONE_REGEX,
  resolveCreator,
  TILL_NUMBER,
  USERS,
} from '../data/memes';
import { api } from '../lib/api';
import {
  isCancelError,
  MAX_INPUT_VIDEO_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  prepareVideoForUpload,
  probeVideoMetadata,
} from '../lib/videoCompress';
import { AdOrder, AppNotification, AppState, ModalState, VideoItem } from '../types';
import { AvatarDisplay, isImageAvatar, processAvatarFile } from './AvatarDisplay';
import { DisclaimerBanner } from './DisclaimerBanner';
import { VideoGrid } from './VideoGrid';

function ModalShell({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 bg-black/85 z-20 flex justify-center overflow-auto">
      <div className="bg-[#0b0d14] w-full max-w-[520px] min-h-full p-[14px] relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 text-white p-2 rounded-full hover:bg-white/10"
        >
          <X className="w-6 h-6" />
        </button>
        {children}
      </div>
    </div>
  );
}

/* 1. Share Modal */
export function ShareModal({
  videoId,
  onClose,
}: {
  videoId: number;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.href.split('#')[0]}#v${videoId}`;
  const text = encodeURIComponent(`Watch this on MEME.COM 😂 ${url}`);

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-3 pr-8">Share video</h3>
      <div className="flex flex-wrap items-center gap-2.5 py-2">
        <a
          className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold text-white"
          href={`https://wa.me/?text=${text}`}
          target="_blank"
          rel="noreferrer"
        >
          WhatsApp
        </a>
        <a
          className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold text-white"
          href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
          target="_blank"
          rel="noreferrer"
        >
          Facebook
        </a>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(url);
            setCopied(true);
          }}
          className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold text-white"
        >
          {copied ? 'Copied ✓' : 'Copy link'}
        </button>
        <a
          className="bg-[#171a26] border border-[#2a2d3d] hover:border-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold text-white"
          href={`/api/videos/${videoId}/mp4?download=1`}
          download={`memes-com-${videoId}.mp4`}
        >
          Download MP4
        </a>
      </div>
      <p className="text-[#a9adbb] text-sm break-all mt-2">{url}</p>
    </ModalShell>
  );
}

/* 2. Search Modal */
export function SearchModal({
  allVideos,
  state,
  onClose,
  onPlay,
  onProfile,
}: {
  allVideos: VideoItem[];
  state: AppState;
  onClose: () => void;
  onPlay: (videoId: number) => void;
  onProfile: (creatorKey: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.toLowerCase().trim();

  const matchedUsers = q
    ? USERS.map((u, idx) => ({ u, idx })).filter(({ u }) =>
        u.name.toLowerCase().includes(q)
      )
    : [];

  const matchedVideos = q
    ? allVideos.filter(
        (v) =>
          v.t.toLowerCase().includes(q) ||
          (CATS[v.c]?.name || '').toLowerCase().includes(q)
      )
    : [];

  return (
    <ModalShell onClose={onClose}>
      <div className="pr-10">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search creators, videos, categories"
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
        />
      </div>

      {q && (
        <div className="mt-2">
          {matchedUsers.map(({ u, idx }) => (
            <button
              key={u.name}
              type="button"
              onClick={() => onProfile('u' + idx)}
              className="w-full flex items-center gap-2.5 py-2 text-left hover:bg-white/5 rounded-lg px-1"
            >
              <div className="w-[46px] h-[46px] rounded-full border-2 border-[#7c3aed] flex items-center justify-center text-[25px] bg-[#2a2d3d]">
                {u.emoji}
              </div>
              <b>{u.name}</b>
            </button>
          ))}
          <VideoGrid videos={matchedVideos} state={state} onPlay={onPlay} />
        </div>
      )}
    </ModalShell>
  );
}

/* 3. Notifications Modal */
export function NotifModal({
  state,
  onClose,
  onPlay,
  onSimulateFollowedDrop,
  onAuth,
  onMyProfile,
  onLogout,
}: {
  state: AppState;
  onClose: () => void;
  onPlay: (videoId: number) => void;
  onSimulateFollowedDrop: () => void;
  onAuth: () => void;
  onMyProfile: () => void;
  onLogout: () => void;
}) {
  const list = state.notifications.slice().reverse();

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-1 pr-8">Notifications</h3>
      <p className="text-[#a9adbb] text-xs mb-3">
        No friends needed — anyone can watch, follow &amp; like. Followers get notified when a creator drops a new video.
      </p>

      <div className="space-y-1.5">
        {list.map((n) => (
          <div
            key={n.id}
            onClick={() => (n.videoId ? onPlay(n.videoId) : undefined)}
            className={`flex items-center gap-2.5 py-2 px-2 rounded-[12px] ${
              n.videoId ? 'cursor-pointer hover:bg-[#171a26]' : ''
            }`}
          >
            <div className="w-[42px] h-[42px] rounded-full border-2 border-[#7c3aed] flex items-center justify-center bg-[#2a2d3d] text-xl shrink-0 overflow-hidden">
              {n.avatar || (state.me && n.actor === state.me) ? (
                <AvatarDisplay
                  avatar={state.me && n.actor === state.me ? state.avatar || n.avatar : n.avatar}
                  alt={n.actor}
                />
              ) : (
                <Bell className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0 text-sm">
              <b>{n.actor}</b> {n.text}
              <span className="text-[#a9adbb] text-xs ml-1.5">· {n.time}</span>
            </div>
            {n.videoId && (
              <span className="text-xs text-[#a78bfa] font-semibold shrink-0">Watch ▶</span>
            )}
          </div>
        ))}
      </div>

      {state.f.length > 0 && (
        <button
          type="button"
          onClick={onSimulateFollowedDrop}
          className="w-full mt-3 bg-[#171a26] border border-[#7c3aed]/60 rounded-[12px] py-2.5 text-xs font-semibold text-[#a78bfa] hover:bg-[#2a2d3d]"
        >
          🔔 Trigger new video alert from a followed creator
        </button>
      )}

      <hr className="border-[#222] my-4" />
      <p className="text-[#a9adbb] text-sm mb-3">
        {state.me ? (
          <>
            Signed in as <b className="text-white">@{state.me}</b> · Ads: {state.ad.imp} shown,{' '}
            {state.ad.done} completed, {state.ad.skip} skipped
          </>
        ) : (
          'Browsing as guest — watch, follow, like & chat freely'
        )}
      </p>

      <div className="flex gap-2">
        {state.me ? (
          <>
            <button
              type="button"
              onClick={onMyProfile}
              className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold"
            >
              My profile
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="bg-[#2a2d3d] rounded-[12px] px-4 py-2.5 font-semibold"
            >
              Log out
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onAuth}
            className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold"
          >
            Create Profile · 1, 2, 3
          </button>
        )}
      </div>
    </ModalShell>
  );
}

/* 4. Menu Modal */
export function MenuModal({
  state,
  onClose,
  onAuth,
  onMyProfile,
  onMyWallet,
  onUpload,
  onSettings,
}: {
  state: AppState;
  onClose: () => void;
  onAuth: () => void;
  onMyProfile: () => void;
  onMyWallet: () => void;
  onUpload: () => void;
  onSettings: () => void;
}) {
  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-3 pr-8">MEME.COM</h3>

      {state.me ? (
        <>
          <button
            type="button"
            onClick={onMyProfile}
            className="w-full flex items-center gap-2.5 py-2 mb-1 text-left hover:opacity-90"
          >
            <div className="w-[46px] h-[46px] rounded-full border-2 border-[#7c3aed] flex items-center justify-center text-[25px] bg-[#2a2d3d] overflow-hidden shrink-0">
              <AvatarDisplay avatar={state.avatar || '🙂'} alt={state.me} />
            </div>
            <div className="min-w-0 flex-1">
              <b className="block truncate">@{state.me}</b>
              <span className="text-xs text-[#a78bfa]">Tap to view profile or change photo</span>
            </div>
          </button>
          <button
            type="button"
            onClick={onMyProfile}
            className="w-full bg-[#2a2d3d] rounded-[12px] px-4 py-3 font-semibold my-1.5 text-center"
          >
            👤 My profile &amp; wallet
          </button>
          <button
            type="button"
            onClick={onMyWallet}
            className="w-full bg-[#2a2d3d] rounded-[12px] px-4 py-3 font-semibold my-1.5 text-center"
          >
            🔒 Private Wallet (KES {(state.w['me:' + state.me] || 0).toLocaleString()})
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onAuth}
          className="w-full bg-[#7c3aed] rounded-[12px] px-4 py-3 font-semibold my-1.5 text-center"
        >
          Register / Login
        </button>
      )}

      <button
        type="button"
        onClick={onUpload}
        className="w-full bg-[#7c3aed] rounded-[12px] px-4 py-3 font-semibold my-1.5 text-center"
      >
        🎬 Upload a meme
      </button>

      <button
        type="button"
        onClick={onSettings}
        className="w-full bg-[#2a2d3d] rounded-[12px] px-4 py-3 font-semibold my-1.5 text-center"
      >
        ⚙ Settings
      </button>
    </ModalShell>
  );
}

/* 5. Auth Modal — Simple 1, 2, 3 Profile Setup */
const AVATARS = ['🙂', '😹', '😎', '🔥', '🐶', '👑'];

export function AuthModal({
  onClose,
  onLogin,
}: {
  onClose: () => void;
  onLogin: (username: string, avatar: string, password?: string) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [avatar, setAvatar] = useState('😹');
  const [photoError, setPhotoError] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    try {
      const dataUrl = await processAvatarFile(file);
      setAvatar(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Failed to load photo.');
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const clean = username.trim().replace(/^@+/, '').replace(/[^\w]/g, '');
    if (clean.length < 2) {
      setFormError('Enter a username (2–20 letters, numbers, or _).');
      return;
    }
    if (password && password.trim().length < 4) {
      setFormError('Optional passcode must be at least 4 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await onLogin(clean, avatar, password.trim() || undefined);
    } catch (err: any) {
      if (err?.needsPassword) {
        setNeedsPassword(true);
      }
      setFormError(err instanceof Error ? err.message : 'Could not create or log into profile.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h2 className="text-2xl font-bold mb-1 pr-8">Create Profile · 1, 2, 3</h2>
      <p className="text-[#a9adbb] text-sm mb-3">
        Fast &amp; simple — upload any photo or pick an emoji, type a name, and go.
      </p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <div className="text-xs text-[#a9adbb] mb-2">1. Upload any photo or pick an emoji</div>
          <div className="flex items-center gap-3 mb-2.5">
            <div className="w-[60px] h-[60px] rounded-full border-2 border-[#7c3aed] bg-[#171a26] flex items-center justify-center text-3xl overflow-hidden shrink-0">
              <AvatarDisplay avatar={avatar} alt="Profile preview" />
            </div>
            <div className="flex-1">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoSelect}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="w-full bg-[#171a26] border border-[#7c3aed]/70 rounded-[12px] py-2.5 px-3 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-[#2a2d3d] transition-colors"
              >
                <Camera className="w-4 h-4 text-[#a78bfa]" />
                <span>{isImageAvatar(avatar) ? 'Change photo' : 'Upload any photo'}</span>
              </button>
              {photoError && <p className="text-[#f87171] text-xs mt-1">{photoError}</p>}
            </div>
          </div>

          <div className="grid grid-cols-6 gap-2">
            {AVATARS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => {
                  setPhotoError('');
                  setAvatar(em);
                }}
                className={`h-11 rounded-[12px] text-2xl flex items-center justify-center transition-colors ${
                  avatar === em
                    ? 'bg-[#7c3aed] ring-2 ring-white/80'
                    : 'bg-[#171a26] border border-[#2a2d3d]'
                }`}
              >
                {em}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs text-[#a9adbb] mb-1">2. Pick your username</div>
          <input
            autoFocus
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (formError) setFormError('');
            }}
            placeholder="username"
            maxLength={20}
            className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
          />
        </div>

        <div>
          <div className="text-xs text-[#a9adbb] mb-1">
            {needsPassword ? 'Passcode required for this profile' : 'Passcode (optional, 4+ chars)'}
          </div>
          <input
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (formError) setFormError('');
            }}
            placeholder={needsPassword ? 'Enter your profile passcode' : 'Optional passcode to lock profile'}
            maxLength={32}
            className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 text-sm"
          />
        </div>

        {formError && <p className="text-[#f87171] text-sm font-medium">{formError}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full bg-[#7c3aed] rounded-[12px] py-3 font-semibold hover:bg-[#6d28d9] disabled:opacity-60"
        >
          {submitting ? 'Creating / Logging in...' : '3. Create Profile / Login'}
        </button>
      </form>
    </ModalShell>
  );
}

/* 6. Upload Modal — Short Title + Emojis, No Description */
const QUICK_EMOJIS = ['😂', '🤣', '😎', '🔥', '💀', '😭'];

async function captureThumbnailFromVideo(
  vid: HTMLVideoElement | null,
  duration: number,
  canUsePreview: boolean
): Promise<string | undefined> {
  if (!vid || !canUsePreview || vid.readyState < 1) {
    return undefined;
  }

  try {
    const targetTime = Math.min(0.5, Math.max(0, duration / 2));
    if (Math.abs(vid.currentTime - targetTime) >= 0.05) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          vid.onseeked = null;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 700);
        vid.onseeked = finish;
        try {
          vid.currentTime = targetTime;
        } catch {
          finish();
        }
      });
    }

    const vw = vid.videoWidth;
    const vh = vid.videoHeight;
    if (!vw || !vh) return undefined;

    const maxSide = 480;
    const scale = Math.min(1, maxSide / Math.max(vw, vh));
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(vw * scale));
    c.height = Math.max(2, Math.round(vh * scale));
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(vid, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', 0.72);
    return dataUrl.startsWith('data:image/') ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}

export function UploadModal({
  onClose,
  onPublish,
}: {
  me: string;
  nextId: number;
  onClose: () => void;
  onPublish: (result: { video: VideoItem; notification: AppNotification }) => void;
}) {
  const [title, setTitle] = useState('');
  const [catIndex, setCatIndex] = useState(0);
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [duration, setDuration] = useState(0);
  const [metaStatus, setMetaStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [previewPlayable, setPreviewPlayable] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [message, setMessage] = useState(
    'Supports 9:16 & 16:9 · Max 60s · Up to 100 MB (small MP4 uploads fast; larger clips compress to ≤ 10 MB).'
  );
  const [publishing, setPublishing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');

  const previewRef = useRef<HTMLVideoElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const metaProbeIdRef = useRef(0);
  const metaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollStatusIntoView = () => {
    setTimeout(() => {
      statusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 30);
  };

  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
    };
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const applyResolvedMetadata = (
    probeId: number,
    d: number,
    w: number,
    h: number,
    bytes: number,
    previewOk: boolean
  ) => {
    if (probeId !== metaProbeIdRef.current) return;
    if (metaTimerRef.current) {
      clearTimeout(metaTimerRef.current);
      metaTimerRef.current = null;
    }
    const detected: '9:16' | '16:9' = h > w ? '9:16' : '16:9';
    setAspectRatio(detected);
    setDuration(d);
    setPreviewPlayable(previewOk);
    setMetaStatus('ready');
    const sizeMb = (bytes / (1024 * 1024)).toFixed(1);
    if (d > MAX_VIDEO_DURATION_SECONDS + 0.5) {
      setHasError(true);
      setMessage(`Too long: ${Math.round(d)}s. Max is 60s.`);
    } else {
      setHasError(false);
      setMessage(
        previewOk
          ? `Format ${detected} · ${Math.round(d)}s · ${sizeMb} MB ✓`
          : `Format ${detected} · ${Math.round(d)}s · ${sizeMb} MB ✓ (preview unavailable, will convert to MP4)`
      );
    }
  };

  const runFallbackMetadataProbe = async (file: File, probeId: number, previewOk: boolean) => {
    const meta = await probeVideoMetadata(file, 10_000);
    if (probeId !== metaProbeIdRef.current) return;
    if (metaTimerRef.current) {
      clearTimeout(metaTimerRef.current);
      metaTimerRef.current = null;
    }
    if (meta) {
      applyResolvedMetadata(probeId, meta.duration, meta.width, meta.height, file.size, previewOk);
    } else {
      setMetaStatus('error');
      setDuration(0);
      setHasError(true);
      setMessage('Could not read video duration or format. Please pick an MP4, MOV, or WebM video.');
      scrollStatusIntoView();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    metaProbeIdRef.current += 1;
    const probeId = metaProbeIdRef.current;
    if (metaTimerRef.current) {
      clearTimeout(metaTimerRef.current);
      metaTimerRef.current = null;
    }

    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|ogv|mkv|3gp)$/i.test(file.name);
    if (!isVideo) {
      setSelectedFile(null);
      setVideoUrl(null);
      setFileSize(0);
      setDuration(0);
      setMetaStatus('error');
      setHasError(true);
      setMessage('Video files only (MP4, MOV, WebM).');
      e.target.value = '';
      scrollStatusIntoView();
      return;
    }
    if (file.size <= 0) {
      setSelectedFile(null);
      setVideoUrl(null);
      setFileSize(0);
      setDuration(0);
      setMetaStatus('error');
      setHasError(true);
      setMessage('Selected video file is empty.');
      e.target.value = '';
      scrollStatusIntoView();
      return;
    }
    if (file.size > MAX_INPUT_VIDEO_BYTES) {
      setSelectedFile(null);
      setVideoUrl(null);
      setFileSize(0);
      setDuration(0);
      setMetaStatus('error');
      setHasError(true);
      setMessage('Original video must be 100 MB or smaller.');
      e.target.value = '';
      scrollStatusIntoView();
      return;
    }

    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setVideoUrl(url);
    setFileSize(file.size);
    setDuration(0);
    setMetaStatus('loading');
    setPreviewPlayable(true);
    setHasError(false);
    setProgressPct(0);
    setProgressStage('');
    setMessage('Checking video...');

    // Timeout fallback in case <video> metadata never fires on mobile/desktop.
    metaTimerRef.current = setTimeout(() => {
      if (probeId !== metaProbeIdRef.current) return;
      void runFallbackMetadataProbe(file, probeId, false);
    }, 6_000);
  };

  const handleCancelProcessing = () => {
    if (!publishing) return;
    abortRef.current?.abort();
  };

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (publishing) return;

    if (!selectedFile || !videoUrl) {
      setHasError(true);
      setMessage('Choose a video file first.');
      scrollStatusIntoView();
      return;
    }
    if (metaStatus === 'loading') {
      setHasError(true);
      setMessage('Still checking video details — please wait a second and tap Publish again.');
      scrollStatusIntoView();
      return;
    }
    if (metaStatus === 'error' || !duration || !Number.isFinite(duration)) {
      setHasError(true);
      setMessage('Choose a valid video first.');
      scrollStatusIntoView();
      return;
    }
    if (duration > MAX_VIDEO_DURATION_SECONDS + 0.5) {
      setHasError(true);
      setMessage('Video exceeds 60 seconds.');
      scrollStatusIntoView();
      return;
    }
    if (fileSize > MAX_INPUT_VIDEO_BYTES) {
      setHasError(true);
      setMessage('Original video must be 100 MB or smaller.');
      scrollStatusIntoView();
      return;
    }
    if (!title.trim()) {
      setHasError(true);
      setMessage('Add a short funny title + emoji.');
      scrollStatusIntoView();
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setPublishing(true);
    setHasError(false);
    setProgressPct(2);
    setProgressStage('Preparing video…');
    setMessage('Preparing video in browser…');
    scrollStatusIntoView();

    void (async () => {
      try {
        setProgressStage('Capturing thumbnail…');
        setProgressPct(4);
        const thumbDataUrl = await captureThumbnailFromVideo(
          previewRef.current,
          duration,
          previewPlayable
        );

        const prepared = await prepareVideoForUpload(selectedFile, {
          signal: controller.signal,
          onProgress: (p) => {
            setProgressStage('Compressing video…');
            setProgressPct(Math.max(5, Math.round(5 + p * 65)));
          },
        });

        const uploadMb = (prepared.file.size / (1024 * 1024)).toFixed(1);
        if (prepared.notice) {
          setMessage(prepared.notice);
        } else {
          setMessage(`Compressed to ${uploadMb} MB MP4. Uploading…`);
        }

        const basePct = prepared.compressed ? 70 : 10;
        const spanPct = prepared.compressed ? 25 : 85;
        setProgressStage(`Uploading (${uploadMb} MB)…`);
        setProgressPct(basePct);

        const uploadedVideoUrl = await api.uploadMediaFile(prepared.file, {
          signal: controller.signal,
          onProgress: (p) => {
            setProgressPct(Math.round(basePct + p * spanPct));
          },
        });

        setProgressStage('Publishing to feed…');
        setProgressPct(98);
        setMessage('Saving video post…');

        const published = await api.publishVideo(
          {
            title: title.trim(),
            cat: catIndex,
            dur: Math.min(MAX_VIDEO_DURATION_SECONDS, Math.max(1, Math.round(duration))),
            aspectRatio,
            videoUrl: uploadedVideoUrl,
            thumbDataUrl,
          },
          controller.signal
        );

        setProgressPct(100);
        abortRef.current = null;
        onPublish(published);
      } catch (err) {
        abortRef.current = null;
        setPublishing(false);
        setProgressPct(0);
        setProgressStage('');
        if (isCancelError(err)) {
          setHasError(false);
          setMessage('Upload cancelled.');
        } else {
          setHasError(true);
          setMessage(err instanceof Error ? err.message : 'Upload failed.');
        }
        scrollStatusIntoView();
      }
    })();
  };

  return (
    <ModalShell
      onClose={() => {
        abortRef.current?.abort();
        onClose();
      }}
    >
      <h3 className="text-xl font-bold mb-2 pr-8">Upload funny video</h3>
      <DisclaimerBanner compact />
      <form onSubmit={handlePublish} className="space-y-2.5">
        <input
          type="file"
          accept="video/*,.mp4,.mov,.webm,.m4v,.ogv,.mkv"
          onChange={handleFileChange}
          disabled={publishing}
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 disabled:opacity-60"
        />
        <div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Short title + emoji 😂"
            maxLength={36}
            disabled={publishing}
            className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 disabled:opacity-60"
          />
          <div className="flex items-center gap-1.5 mt-1.5">
            <span className="text-xs text-[#a9adbb] mr-1">Add emoji:</span>
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                disabled={publishing}
                onClick={() =>
                  setTitle((prev) => (prev.length + em.length <= 36 ? prev + em : prev))
                }
                className="bg-[#171a26] border border-[#2a2d3d] rounded-lg px-2.5 py-1 text-base hover:border-[#7c3aed] disabled:opacity-60"
              >
                {em}
              </button>
            ))}
          </div>
        </div>
        <select
          value={catIndex}
          onChange={(e) => setCatIndex(Number(e.target.value))}
          disabled={publishing}
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 disabled:opacity-60"
        >
          {CATS.map((c, idx) => (
            <option key={c.name} value={idx}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={publishing}
            onClick={() => setAspectRatio('9:16')}
            className={`flex-1 rounded-[12px] py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
              aspectRatio === '9:16'
                ? 'bg-[#7c3aed] text-white'
                : 'bg-[#171a26] border border-[#2a2d3d] text-[#a9adbb]'
            }`}
          >
            9:16 (60s max)
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={() => setAspectRatio('16:9')}
            className={`flex-1 rounded-[12px] py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
              aspectRatio === '16:9'
                ? 'bg-[#7c3aed] text-white'
                : 'bg-[#171a26] border border-[#2a2d3d] text-[#a9adbb]'
            }`}
          >
            16:9 (60s max)
          </button>
        </div>

        {videoUrl && previewPlayable && (
          <video
            key={videoUrl}
            ref={previewRef}
            src={videoUrl}
            controls
            playsInline
            muted
            preload="metadata"
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              const d = el.duration;
              const probeId = metaProbeIdRef.current;
              if (Number.isFinite(d) && d > 0 && el.videoWidth > 0 && el.videoHeight > 0) {
                applyResolvedMetadata(
                  probeId,
                  d,
                  el.videoWidth,
                  el.videoHeight,
                  fileSize,
                  true
                );
              } else if (selectedFile) {
                void runFallbackMetadataProbe(selectedFile, probeId, true);
              }
            }}
            onError={() => {
              const probeId = metaProbeIdRef.current;
              setPreviewPlayable(false);
              if (selectedFile) {
                void runFallbackMetadataProbe(selectedFile, probeId, false);
              }
            }}
            className={
              aspectRatio === '9:16'
                ? 'aspect-[9/16] max-h-60 mx-auto rounded-[12px] bg-black object-cover'
                : 'aspect-[16/9] w-full max-h-60 rounded-[12px] bg-black object-cover'
            }
          />
        )}

        <div ref={statusRef} className="space-y-2">
          {publishing && (
            <div className="bg-[#171a26] border border-[#2a2d3d] rounded-[12px] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs text-[#e2e4ec]">
                <span>{progressStage || 'Processing…'}</span>
                <span className="font-semibold tabular-nums">{progressPct}%</span>
              </div>
              <div className="w-full h-2.5 bg-[#0f111a] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#7c3aed] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancelProcessing}
                className="w-full bg-[#242838] hover:bg-[#2f3449] border border-[#3a3f55] rounded-[10px] py-2 text-xs font-semibold text-white transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          <p
            role={hasError ? 'alert' : undefined}
            className={
              hasError
                ? 'text-[#f87171] bg-[#2a1215] border border-[#f87171]/40 rounded-[10px] px-3 py-2 text-sm font-medium'
                : 'text-[#a9adbb] text-sm'
            }
          >
            {message}
          </p>
        </div>

        <button
          type="submit"
          disabled={publishing || metaStatus === 'loading'}
          className="w-full bg-[#7c3aed] rounded-[12px] py-3 font-semibold disabled:opacity-60"
        >
          {publishing ? 'Processing…' : metaStatus === 'loading' ? 'Checking video…' : 'Publish'}
        </button>
      </form>
    </ModalShell>
  );
}

/* 7. Settings Modal */
export function SettingsModal({
  avatar,
  bio,
  onClose,
  onUpdateAvatar,
  onSaveBio,
  onLogout,
  onOpenAdmin,
}: {
  avatar: string;
  bio: string;
  onClose: () => void;
  onUpdateAvatar: (newAvatar: string) => void;
  onSaveBio: (newBio: string) => void;
  onLogout: () => void;
  onOpenAdmin: () => void;
}) {
  const [val, setVal] = useState(bio);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');
    try {
      const dataUrl = await processAvatarFile(file);
      onUpdateAvatar(dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Failed to load photo.');
    }
    e.target.value = '';
  };

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-3 pr-8">Settings</h3>

      <div className="mb-4 bg-[#171a26] border border-[#2a2d3d] rounded-[14px] p-3">
        <label className="text-[#a9adbb] text-xs block mb-2">Profile photo</label>
        <div className="flex items-center gap-3">
          <div className="w-[60px] h-[60px] rounded-full border-2 border-[#7c3aed] bg-[#2a2d3d] flex items-center justify-center text-3xl overflow-hidden shrink-0">
            <AvatarDisplay avatar={avatar} alt="Your profile photo" />
          </div>
          <div className="flex-1 space-y-1.5">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="w-full bg-[#7c3aed] rounded-[10px] py-2 px-3 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-[#6d28d9]"
            >
              <Camera className="w-4 h-4" />
              <span>{isImageAvatar(avatar) ? 'Change profile photo' : 'Upload profile photo'}</span>
            </button>
            <div className="flex items-center gap-1.5">
              {AVATARS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => onUpdateAvatar(em)}
                  className={`flex-1 h-8 rounded-[8px] text-base flex items-center justify-center ${
                    avatar === em
                      ? 'bg-[#7c3aed] ring-1 ring-white/80'
                      : 'bg-[#0b0d14] border border-[#2a2d3d]'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>
        {photoError && <p className="text-[#f87171] text-xs mt-2">{photoError}</p>}
      </div>

      <label className="text-[#a9adbb] text-sm block mb-1">Bio</label>
      <textarea
        rows={2}
        value={val}
        onChange={(e) => setVal(e.target.value)}
        className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 mb-2"
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onSaveBio(val)}
          className="bg-[#7c3aed] rounded-[12px] px-4 py-2.5 font-semibold"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="bg-[#2a2d3d] rounded-[12px] px-4 py-2.5 font-semibold"
        >
          Log out
        </button>
      </div>

      <hr className="border-[#222] my-4" />
      <button
        type="button"
        onClick={onOpenAdmin}
        className="w-full bg-[#2a2d3d] rounded-[12px] px-4 py-3 font-semibold"
      >
        Admin: approve ad payments
      </button>
    </ModalShell>
  );
}

/* 8. Ad Booking + Payment Flow Modals */
export function AdFormModal({
  video,
  state,
  onClose,
  onCreateOrder,
}: {
  video: VideoItem;
  state: AppState;
  onClose: () => void;
  onCreateOrder: (payload: {
    adv: string;
    text: string;
    img: string;
    amt: number;
    phone: string;
    owner: string;
    vt: string;
  }) => Promise<void>;
}) {
  const creator = resolveCreator(video.u, state);
  const [adv, setAdv] = useState('');
  const [text, setText] = useState('');
  const [phone, setPhone] = useState('');
  const [amt, setAmt] = useState(500);
  const [imgFile, setImgFile] = useState<File | null>(null);
  const [msg, setMsg] = useState(
    'Admin collects 100%, deducts 50% commission, and credits 50% to this creator.'
  );
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = phone.replace(/\s/g, '');
    if (!adv.trim() || !text.trim() || !imgFile || !PHONE_REGEX.test(cleanPhone)) {
      setMsg('Fill every field with a valid phone and an image.');
      return;
    }

    setBusy(true);
    setMsg('Creating order...');

    const imgData = await new Promise<string>((resolve) => {
      const im = new Image();
      const objUrl = URL.createObjectURL(imgFile);
      im.onload = () => {
        const c = document.createElement('canvas');
        const s = Math.min(1, 480 / im.width);
        c.width = im.width * s;
        c.height = im.height * s;
        c.getContext('2d')?.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(objUrl);
        resolve(c.toDataURL('image/jpeg', 0.6));
      };
      im.src = objUrl;
    });

    try {
      await onCreateOrder({
        adv: adv.trim(),
        text: text.trim(),
        img: imgData,
        amt,
        phone: cleanPhone,
        owner: creator.key,
        vt: video.t,
      });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to create ad order.');
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-1 pr-8">Advertise on this video</h3>
      <p className="text-[#a9adbb] text-sm mb-3">
        "{video.t}" by @{creator.name}. No account needed.
      </p>

      <form onSubmit={handleSubmit} className="space-y-2.5">
        <input
          value={adv}
          onChange={(e) => setAdv(e.target.value)}
          placeholder="Business / advertiser name"
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
        />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ad message"
          maxLength={60}
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
        />
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="M-Pesa phone, 07XXXXXXXX"
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
        />
        <div>
          <label className="text-[#a9adbb] text-sm block mb-1">Ad image</label>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setImgFile(e.target.files?.[0] || null)}
            className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
          />
        </div>
        <select
          value={amt}
          onChange={(e) => setAmt(Number(e.target.value))}
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
        >
          {Object.entries(PACKAGES).map(([price, pkg]) => (
            <option key={price} value={price}>
              KES {Number(price).toLocaleString()}: {pkg.imp} plays, {pkg.dur}s
              {pkg.skip ? ', skippable' : ''}
            </option>
          ))}
        </select>

        <p className="text-[#a9adbb] text-sm">{msg}</p>
        <button
          type="submit"
          disabled={busy}
          className="w-full bg-[#7c3aed] rounded-[12px] py-3 font-semibold disabled:opacity-60"
        >
          Continue to payment
        </button>
      </form>
    </ModalShell>
  );
}

export function PayScreenModal({
  order,
  initialError,
  onClose,
  onStartStk,
  onTillClaim,
}: {
  order: AdOrder;
  initialError?: string;
  onClose: () => void;
  onStartStk: (orderId: string) => Promise<void>;
  onTillClaim: (orderId: string, code: string) => Promise<{ ok: boolean; msg?: string }>;
}) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(initialError || '');
  const [busy, setBusy] = useState(false);

  const handleStk = async () => {
    setBusy(true);
    setMsg('Sending prompt...');
    await onStartStk(order.id);
  };

  const handleTill = async () => {
    const clean = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{8,12}$/.test(clean)) {
      setMsg('Enter the 8-12 character M-Pesa code.');
      return;
    }
    setBusy(true);
    const res = await onTillClaim(order.id, clean);
    setBusy(false);
    if (!res.ok) setMsg(res.msg || 'Invalid code');
  };

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-1 pr-8">Pay KES {order.amt.toLocaleString()}</h3>
      <p className="text-[#a9adbb] text-sm mb-4">
        Order {order.id} · {PACKAGES[order.amt]?.imp} plays on "{order.vt}"
      </p>

      <button
        type="button"
        disabled={busy}
        onClick={handleStk}
        className="w-full bg-[#7c3aed] rounded-[12px] py-3 font-semibold"
      >
        Pay with M-Pesa (prompt to {order.phone})
      </button>

      <p className="text-[#a9adbb] text-sm text-center my-3">
        or pay manually to Till {TILL_NUMBER} and enter the code
      </p>

      <input
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="M-Pesa code, e.g. SJK3L9XYZ1"
        className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
      />
      {msg && <p className="text-[#a9adbb] text-sm my-2">{msg}</p>}
      <button
        type="button"
        disabled={busy}
        onClick={handleTill}
        className="w-full bg-[#2a2d3d] rounded-[12px] py-3 font-semibold mt-1"
      >
        Submit code for review
      </button>
    </ModalShell>
  );
}

export function StkModal({
  order,
  onClose,
  onConfirm,
  onCancel,
}: {
  order: AdOrder;
  onClose: () => void;
  onConfirm: (order: AdOrder, pin: string) => Promise<void>;
  onCancel: (order: AdOrder) => Promise<void>;
}) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSend = async () => {
    if (pin.length !== 4) {
      setMsg('Enter your 4-digit PIN.');
      return;
    }
    setBusy(true);
    setMsg('Processing payment...');
    await onConfirm(order, pin);
  };

  return (
    <ModalShell onClose={onClose}>
      <div className="bg-[#111] border-2 border-[#444] rounded-[22px] p-5 text-center mt-8">
        <div className="text-[#a9adbb] text-sm mb-2">
          📱 M-PESA request on {order.phone}
        </div>
        <p className="mb-3">
          Pay <b>KES {order.amt.toLocaleString()}</b> to MEME.COM?
        </p>
        <input
          type="password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="M-Pesa PIN (demo: 0000 = wrong PIN)"
          className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3 mb-3 text-center"
        />
        <div className="flex justify-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleSend}
            className="bg-[#7c3aed] rounded-[12px] px-5 py-2.5 font-semibold"
          >
            Send
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancel(order)}
            className="bg-[#2a2d3d] rounded-[12px] px-5 py-2.5 font-semibold"
          >
            Cancel
          </button>
        </div>
      </div>
      {msg && <p className="text-[#a9adbb] text-sm text-center mt-3">{msg}</p>}
    </ModalShell>
  );
}

/* 9. Admin Modals */
export function AdminPinModal({
  onClose,
  onUnlock,
}: {
  onClose: () => void;
  onUnlock: () => Promise<void>;
}) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [needsClaim, setNeedsClaim] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busy, setBusy] = useState(false);

  const onUnlockRef = useRef(onUnlock);
  onUnlockRef.current = onUnlock;

  useEffect(() => {
    let active = true;
    api
      .adminStatus()
      .then(async (res) => {
        if (!active) return;
        if (res.unlocked) {
          try {
            await onUnlockRef.current();
            return;
          } catch {
            // fall through to PIN prompt if admin cookie was rejected
          }
        }
        if (!active) return;
        setNeedsClaim(!res.configured && !res.claimed);
      })
      .catch(() => {
        if (active) setErr('Could not check admin status.');
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (pin.trim().length < 4) {
      setErr('Enter at least 4 characters.');
      return;
    }
    setBusy(true);
    try {
      if (needsClaim) {
        await api.adminClaim(pin.trim());
      } else {
        await api.adminUnlock(pin.trim());
      }
      await onUnlock();
    } catch (error: any) {
      if (error?.needsClaim) {
        setNeedsClaim(true);
      }
      setErr(error instanceof Error ? error.message : 'Admin authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-1 pr-8">
        {needsClaim ? 'Claim First-Run Admin PIN' : 'Admin'}
      </h3>
      {needsClaim && (
        <p className="text-[#a9adbb] text-xs mb-3">
          No server Admin PIN is configured yet. Choose your Admin passcode now to lock the Admin &amp; Private Commission Wallet.
        </p>
      )}
      {loadingStatus ? (
        <p className="text-[#a9adbb] text-sm">Checking server status…</p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-2.5">
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder={needsClaim ? 'Choose Admin passcode (4+ chars)' : 'Enter Admin passcode'}
            className="w-full bg-[#171a26] border border-[#2a2d3d] rounded-[12px] text-white p-3"
          />
          {err && <p className="text-[#f87171] text-sm">{err}</p>}
          <button
            type="submit"
            disabled={busy}
            className="bg-[#7c3aed] rounded-[12px] px-5 py-2.5 font-semibold disabled:opacity-60"
          >
            {busy ? 'Verifying...' : needsClaim ? 'Save & Open Admin' : 'Open'}
          </button>
        </form>
      )}
    </ModalShell>
  );
}

export function AdminModal({
  state,
  onClose,
  onDecide,
  onDeductAndCredit,
  onWithdrawCommission,
}: {
  state: AppState;
  onClose: () => void;
  onDecide: (orderId: string, approve: boolean) => void;
  onDeductAndCredit: (orderId: string) => void;
  onWithdrawCommission: (amount: number, phone: string) => Promise<{ ok: boolean; msg?: string }>;
}) {
  const [wdAmt, setWdAmt] = useState('');
  const [wdPhone, setWdPhone] = useState('');
  const [wdMsg, setWdMsg] = useState('');

  const pending = state.orders.filter((o) => o.st === 'pending_review');
  const collected100 = state.orders.filter((o) => o.st === 'collected_100');
  const liveAds = state.ads.filter((a) => a.orderId);
  const totalCollected100 = state.tx
    .filter((t) => t.k === 'platform' && t.type === 'admin_collect')
    .reduce((a, t) => a + t.a, 0);
  const commissionBal = state.w.commission_private || 0;
  const commissionTx = state.tx
    .filter((t) => t.k === 'commission_private')
    .slice()
    .reverse()
    .slice(0, 6);

  const handleCommissionWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = wdPhone.replace(/\s/g, '');
    if (!PHONE_REGEX.test(cleaned)) {
      setWdMsg('Enter a valid M-Pesa number.');
      return;
    }
    setWdMsg('Requesting...');
    const res = await onWithdrawCommission(Number(wdAmt), cleaned);
    if (!res.ok) {
      setWdMsg(res.msg || 'Withdrawal failed.');
      return;
    }
    setWdAmt('');
    setWdMsg('');
  };

  return (
    <ModalShell onClose={onClose}>
      <h3 className="text-xl font-bold mb-3 pr-8">Admin & Private Commission Wallet</h3>

      {/* Admin Wallet (100% Fee Pool) */}
      <div className="bg-[#171a26] rounded-[16px] p-4 mb-3">
        <div className="text-[#a9adbb] text-xs uppercase tracking-wide">
          Admin Wallet (100% Fee Collection Pool)
        </div>
        <div className="text-[28px] font-extrabold tabular-nums mt-0.5">
          KES {(state.w.platform || 0).toLocaleString()}
        </div>
        <small className="text-[#a9adbb] tabular-nums">
          Total 100% fees collected: KES {totalCollected100.toLocaleString()}
        </small>
      </div>

      {/* Private 50% Advert Commission Wallet */}
      <div className="bg-[#171a26] rounded-[16px] p-4 mb-4">
        <div className="text-[#a9adbb] text-xs">
          🔒 Private Commission Wallet (50% advert commission)
        </div>
        <div className="text-[28px] font-extrabold text-[#a78bfa] tabular-nums mt-0.5">
          KES {commissionBal.toLocaleString()}
        </div>
        <small className="text-[#a9adbb] block mb-2.5">
          Retained 50% after Admin Wallet deducts &amp; credits 50% to host creators.
        </small>

        <form onSubmit={handleCommissionWithdraw} className="space-y-2">
          <div className="flex gap-2">
            <input
              type="number"
              value={wdAmt}
              onChange={(e) => setWdAmt(e.target.value)}
              placeholder="KES (min 100)"
              className="w-1/2 bg-[#0b0d14] border border-[#2a2d3d] rounded-[10px] text-white p-2.5 text-sm"
            />
            <input
              type="text"
              value={wdPhone}
              onChange={(e) => setWdPhone(e.target.value)}
              placeholder="07XXXXXXXX"
              className="w-1/2 bg-[#0b0d14] border border-[#2a2d3d] rounded-[10px] text-white p-2.5 text-sm"
            />
          </div>
          {wdMsg && <p className="text-[#a9adbb] text-xs">{wdMsg}</p>}
          <button
            type="submit"
            className="w-full bg-[#7c3aed] rounded-[10px] py-2.5 text-sm font-semibold hover:bg-[#6d28d9]"
          >
            Withdraw 50% Commission to M-Pesa
          </button>
        </form>

        {commissionTx.length > 0 && (
          <div className="mt-3 pt-2 border-t border-[#2a2d3d] space-y-1.5">
            {commissionTx.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between text-xs">
                <span className="text-[#a9adbb] truncate pr-2">
                  {tx.type === 'commission' ? `50% Commission (${tx.ref})` : `Withdrawal · ${tx.st}`}
                </span>
                <b className={`tabular-nums ${tx.a > 0 ? 'text-[#4ade80]' : 'text-[#f87171]'}`}>
                  {tx.a > 0 ? '+' : ''}
                  {tx.a}
                </b>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step 1: Collect 100% into Admin Wallet */}
      <h4 className="font-bold mb-2">1. Till payments to collect (100% to Admin)</h4>
      {pending.length === 0 ? (
        <p className="text-[#a9adbb] text-sm mb-4">None pending.</p>
      ) : (
        <div className="space-y-2 mb-4">
          {pending.map((o) => (
            <div key={o.id} className="flex items-center gap-2.5 py-2 border-b border-[#1e2130]">
              <img
                src={o.img}
                alt={o.adv}
                referrerPolicy="no-referrer"
                className="w-[60px] h-[45px] object-cover rounded-[8px] shrink-0"
              />
              <div className="flex-1 min-w-0">
                <b>{o.adv}</b> KES {o.amt}
                <br />
                <small className="text-[#a9adbb]">
                  {o.receipt} · {o.vt}
                </small>
              </div>
              <button
                type="button"
                onClick={() => onDecide(o.id, true)}
                className="bg-[#7c3aed] rounded-[12px] px-3 py-2 text-xs font-semibold whitespace-nowrap"
              >
                Collect 100%
              </button>
              <button
                type="button"
                onClick={() => onDecide(o.id, false)}
                className="bg-[#2a2d3d] rounded-[12px] px-3 py-2 text-xs font-semibold"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Step 2: Deduct 50% from Admin Wallet & Credit Host User */}
      <h4 className="font-bold mb-2">2. Admin Wallet: Deduct 50% &amp; Credit Host User</h4>
      {collected100.length === 0 ? (
        <p className="text-[#a9adbb] text-sm mb-4">No 100% fees awaiting 50% split.</p>
      ) : (
        <div className="space-y-2 mb-4">
          {collected100.map((o) => {
            const half = o.amt / 2;
            const ownerLabel = o.owner.startsWith('me:')
              ? '@' + o.owner.slice(3)
              : o.owner;
            return (
              <div key={o.id} className="flex items-center gap-2.5 py-2 border-b border-[#1e2130]">
                <div className="flex-1 min-w-0">
                  <b>{o.adv}</b> · 100% in Admin: KES {o.amt.toLocaleString()}
                  <br />
                  <small className="text-[#a9adbb]">
                    Deduct 50% (KES {half}) → Credit {ownerLabel} · Keep 50% (KES {o.amt - half})
                  </small>
                </div>
                <button
                  type="button"
                  onClick={() => onDeductAndCredit(o.id)}
                  className="bg-[#7c3aed] rounded-[12px] px-3 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  Deduct 50% &amp; Credit
                </button>
              </div>
            );
          })}
        </div>
      )}

      <h4 className="font-bold mb-2">Live ads</h4>
      {liveAds.length === 0 ? (
        <p className="text-[#a9adbb] text-sm mb-4">None.</p>
      ) : (
        <div className="space-y-1 mb-4">
          {liveAds.map((a) => (
            <div key={a.orderId} className="text-[#a9adbb] text-sm tabular-nums">
              {a.n} · {a.imp} plays, {a.left} left
            </div>
          ))}
        </div>
      )}

      <h4 className="font-bold mb-2">API &amp; Wallet log</h4>
      <pre className="text-[#a9adbb] whitespace-pre-wrap text-[11px] bg-[#171a26] p-3 rounded-xl">
        {state.log.join('\n') || 'No API events yet.'}
      </pre>
    </ModalShell>
  );
}

export function SimpleInfoModal({
  modal,
  onClose,
}: {
  modal: Extract<ModalState, { type: 'paid' | 'till_submitted' }>;
  onClose: () => void;
}) {
  return (
    <ModalShell onClose={onClose}>
      {modal.type === 'paid' ? (
        <>
          <h3 className="text-xl font-bold mb-2 pr-8">Payment received ✓</h3>
          <p className="text-white/90">
            Receipt <b>{modal.receipt}</b>. Your ad (order {modal.orderId}) is now live on this
            creator's videos. Keep the order ID for support.
          </p>
        </>
      ) : (
        <>
          <h3 className="text-xl font-bold mb-2 pr-8">Submitted ✓</h3>
          <p className="text-white/90">
            We will verify your Till payment. Your ad goes live once approved.
          </p>
        </>
      )}
    </ModalShell>
  );
}
