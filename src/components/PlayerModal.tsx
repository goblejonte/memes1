import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Forward,
  Heart,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { buildDefaultChats, DEFAULT_ADS, fmt, mmss, resolveCreator } from '../data/memes';
import { playInteractionSound, triggerHapticFeedback } from '../lib/feedback';
import { AdItem, AppState, VideoItem } from '../types';
import { AvatarDisplay } from './AvatarDisplay';
import { ChatThread } from './ChatThread';

interface PlayerModalProps {
  video: VideoItem;
  allVideos: VideoItem[];
  state: AppState;
  onClose: () => void;
  onProfile: (creatorKey: string) => void;
  onFollow: (creatorKey: string) => void;
  onLike: (videoId: number) => void;
  onBookmark: (videoId: number) => void;
  onShare: (videoId: number) => void;
  onNext: (videoId: number) => void;
  onAdEvent: (event: 'imp' | 'done' | 'skip', orderId?: string) => void;
  onAddReply: (videoId: number, parentId: string | null, text: string) => void;
  onToggleChatLike: (messageId: string) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

export function PlayerModal({
  video,
  state,
  onClose,
  onProfile,
  onFollow,
  onLike,
  onBookmark,
  onShare,
  onNext,
  onAdEvent,
  onAddReply,
  onToggleChatLike,
}: PlayerModalProps) {
  const chatCount = (state.chats[video.id] || buildDefaultChats(video)).length;
  const creator = resolveCreator(video.u, state);
  const isFollowing = state.f.includes(creator.key);
  const isLiked = state.l.includes(video.id);
  const isSaved = state.saved.includes(video.id);
  const likeCount = video.likes + (isLiked ? 1 : 0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const videoSrc = video.url || `/api/videos/${video.id}/mp4`;

  const [clock, setClock] = useState(0);
  const [realDuration, setRealDuration] = useState(video.dur);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(0);
  const [activeAd, setActiveAd] = useState<{ ad: AdItem; elapsed: number } | null>(null);
  const [likePulseKey, setLikePulseKey] = useState(0);
  const [sharePulseKey, setSharePulseKey] = useState(0);
  const [savePulseKey, setSavePulseKey] = useState(0);

  const playbackRate = SPEED_OPTIONS[speedIndex];
  const effectiveDur = realDuration > 0 && Number.isFinite(realDuration) ? realDuration : video.dur;

  const engineRef = useRef({
    playing: true,
    clock: 0,
    adDone: false,
    ad: null as { ad: AdItem; elapsed: number } | null,
    lastTs: performance.now(),
  });

  const playVideoSafely = useCallback((vid: HTMLVideoElement) => {
    vid.playbackRate = SPEED_OPTIONS[speedIndex];
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err: unknown) => {
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
        if (name === 'NotAllowedError' && !vid.muted) {
          vid.muted = true;
          setMuted(true);
          vid.play().catch(() => {});
        }
      });
    }
  }, [speedIndex]);

  // Reset engine whenever video changes
  useEffect(() => {
    engineRef.current = {
      playing: true,
      clock: 0,
      adDone: false,
      ad: null,
      lastTs: performance.now(),
    };
    setClock(0);
    setRealDuration(video.dur);
    setBufferedPct(0);
    setIsBuffering(true);
    setPlaying(true);
    setActiveAd(null);

    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.muted = muted;
      playVideoSafely(videoRef.current);
    }
  }, [video.id, videoSrc, video.dur]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  useEffect(() => {
    let rafId = 0;

    const tick = (ts: number) => {
      const eng = engineRef.current;
      const dt = Math.min(0.1, (ts - eng.lastTs) / 1000);
      eng.lastTs = ts;

      if (eng.ad) {
        eng.ad.elapsed += dt;
        setActiveAd({ ad: eng.ad.ad, elapsed: eng.ad.elapsed });
        if (eng.ad.elapsed >= eng.ad.ad.dur) {
          eng.ad = null;
          setActiveAd(null);
          eng.lastTs = performance.now();
          onAdEvent('done');
          if (eng.playing && videoRef.current) {
            playVideoSafely(videoRef.current);
          }
        }
      } else if (eng.playing && videoRef.current) {
        eng.clock = videoRef.current.currentTime;
        if (videoRef.current.ended) {
          eng.playing = false;
          eng.clock = effectiveDur;
          setPlaying(false);
        }

        if (!eng.adDone && eng.clock >= 3) {
          eng.adDone = true;
          const ownAds = state.ads.filter(
            (x) => x.owner === creator.key && (x.left == null || x.left > 0)
          );
          const pool = ownAds.length ? ownAds : DEFAULT_ADS;
          const picked = pool[Math.floor(Math.random() * pool.length)];
          eng.ad = { ad: picked, elapsed: 0 };
          setActiveAd({ ad: picked, elapsed: 0 });
          videoRef.current.pause();
          onAdEvent('imp', picked.orderId);
        }

        setClock(eng.clock);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [creator.key, effectiveDur, onAdEvent, playVideoSafely, state.ads]);

  const togglePlay = useCallback(() => {
    const eng = engineRef.current;
    if (eng.ad) return;
    eng.playing = !eng.playing;
    eng.lastTs = performance.now();
    setPlaying(eng.playing);
    if (videoRef.current) {
      if (eng.playing) {
        if (videoRef.current.ended) {
          videoRef.current.currentTime = 0;
        }
        playVideoSafely(videoRef.current);
      } else {
        videoRef.current.pause();
      }
    }
  }, [playVideoSafely]);

  const handleReplay = () => {
    const eng = engineRef.current;
    if (eng.ad) return;
    eng.clock = 0;
    eng.playing = true;
    eng.lastTs = performance.now();
    setClock(0);
    setPlaying(true);
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      playVideoSafely(videoRef.current);
    }
  };

  const handleSkipAd = (e: React.MouseEvent) => {
    e.stopPropagation();
    const eng = engineRef.current;
    if (!eng.ad) return;
    const sk = eng.ad.ad.skip;
    if (!sk || eng.ad.elapsed < sk) return;
    eng.ad = null;
    setActiveAd(null);
    eng.lastTs = performance.now();
    onAdEvent('skip');
    if (eng.playing && videoRef.current) {
      playVideoSafely(videoRef.current);
    }
  };

  const seekTo = useCallback(
    (nextSec: number) => {
      const eng = engineRef.current;
      if (eng.ad) return;
      const clamped = Math.max(0, Math.min(effectiveDur, nextSec));
      eng.clock = clamped;
      eng.lastTs = performance.now();
      setClock(clamped);
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
    },
    [effectiveDur]
  );

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekTo(ratio * effectiveDur);
  };

  const toggleMute = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      const next = !muted;
      setMuted(next);
      if (videoRef.current) {
        videoRef.current.muted = next;
      }
    },
    [muted]
  );

  const handleLikeClick = () => {
    playInteractionSound(isLiked ? 'unlike' : 'like');
    triggerHapticFeedback(isLiked ? 10 : [12, 24, 16]);
    setLikePulseKey((k) => k + 1);
    onLike(video.id);
  };

  const handleShareClick = () => {
    playInteractionSound('share');
    triggerHapticFeedback(14);
    setSharePulseKey((k) => k + 1);
    onShare(video.id);
  };

  const handleSaveClick = () => {
    playInteractionSound(isSaved ? 'unsave' : 'save');
    triggerHapticFeedback(isSaved ? 10 : 16);
    setSavePulseKey((k) => k + 1);
    onBookmark(video.id);
  };

  const updateBuffered = (vid: HTMLVideoElement) => {
    if (!vid.buffered.length || !vid.duration) return;
    const end = vid.buffered.end(vid.buffered.length - 1);
    setBufferedPct(Math.min(100, (end / vid.duration) * 100));
  };

  const progressPct = Math.min(100, (clock / Math.max(0.1, effectiveDur)) * 100);
  const adRem = activeAd ? Math.max(0, Math.ceil(activeAd.ad.dur - activeAd.elapsed)) : 0;
  const canSkip = Boolean(
    activeAd && activeAd.ad.skip > 0 && activeAd.elapsed >= activeAd.ad.skip
  );

  return (
    <div className="fixed inset-0 bg-black/85 z-20 flex justify-center overflow-auto">
      <div className="bg-[#0b0d14] w-full max-w-[520px] min-h-full p-[14px] relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close player"
          className="absolute right-3 top-3 text-white p-2 rounded-full hover:bg-white/10"
        >
          <X className="w-6 h-6" />
        </button>

        <div className="flex items-center gap-[10px] py-2 pr-10">
          <button
            type="button"
            onClick={() => onProfile(creator.key)}
            className="w-[46px] h-[46px] rounded-full border-2 border-[#7c3aed] flex items-center justify-center text-[25px] bg-[#2a2d3d] shrink-0 overflow-hidden"
          >
            <AvatarDisplay avatar={creator.avatar} alt={creator.name} />
          </button>
          <button
            type="button"
            onClick={() => onProfile(creator.key)}
            className="flex-1 min-w-0 text-left"
          >
            <div className="flex items-center gap-1.5 font-bold truncate">
              <span className="truncate">{creator.name}</span>
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#3b82f6] shrink-0">
                <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
              </span>
            </div>
            <small className="text-[#a9adbb] block">@{creator.name.toLowerCase()}</small>
          </button>

          {!creator.isMe && (
            <button
              type="button"
              onClick={() => onFollow(creator.key)}
              className={`rounded-[12px] px-4 py-2 font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                isFollowing ? 'bg-[#2a2d3d] text-white' : 'bg-[#7c3aed] text-white'
              }`}
            >
              {!isFollowing && <UserPlus className="w-4 h-4" />}
              <span>{isFollowing ? 'Following' : 'Follow'}</span>
            </button>
          )}
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={togglePlay}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              togglePlay();
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              seekTo(clock - 2);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              seekTo(clock + 2);
            } else if (e.key.toLowerCase() === 'm') {
              e.preventDefault();
              toggleMute();
            }
          }}
          className="relative bg-black rounded-[14px] overflow-hidden cursor-pointer select-none"
        >
          <video
            ref={videoRef}
            src={videoSrc}
            poster={video.thumb}
            muted={muted}
            autoPlay
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (d && Number.isFinite(d)) {
                setRealDuration(d);
              }
              updateBuffered(e.currentTarget);
            }}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration;
              if (d && Number.isFinite(d)) {
                setRealDuration(d);
              }
            }}
            onCanPlay={(e) => {
              setIsBuffering(false);
              if (engineRef.current.playing && !engineRef.current.ad && e.currentTarget.paused) {
                playVideoSafely(e.currentTarget);
              }
            }}
            onPlaying={() => setIsBuffering(false)}
            onWaiting={() => setIsBuffering(true)}
            onProgress={(e) => updateBuffered(e.currentTarget)}
            className={
              video.aspectRatio === '9:16'
                ? 'aspect-[9/16] max-h-[60vh] mx-auto block bg-black object-cover'
                : 'aspect-[16/9] w-full max-h-[60vh] block bg-black object-cover'
            }
          />

          {isBuffering && playing && !activeAd && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-11 h-11 rounded-full bg-black/65 flex items-center justify-center">
                <Loader2 className="w-6 h-6 text-white animate-spin" />
              </div>
            </div>
          )}

          {!playing && !activeAd && (
            <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
              <div className="w-14 h-14 rounded-full bg-black/75 flex items-center justify-center">
                <span className="ml-1 border-l-[18px] border-l-white border-y-[11px] border-y-transparent" />
              </div>
            </div>
          )}

          {!activeAd && (
            <button
              type="button"
              onClick={toggleMute}
              title={muted ? 'Unmute audio' : 'Mute audio'}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              aria-pressed={!muted}
              className="absolute right-3 bottom-3 z-10 w-10 h-10 rounded-full bg-black/70 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white hover:bg-black/90 transition-colors"
            >
              {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
          )}

          {activeAd && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="ad-pulse absolute inset-0 bg-gradient-to-br from-[#f59e0b] to-[#be123c] flex flex-col items-center justify-center text-center p-5"
            >
              <span className="absolute left-2.5 top-2.5 bg-black/65 px-2 py-[3px] rounded-[6px] text-xs font-medium">
                Ad · {activeAd.ad.n}
              </span>

              {activeAd.ad.img ? (
                <img
                  src={activeAd.ad.img}
                  alt={activeAd.ad.n}
                  referrerPolicy="no-referrer"
                  className="max-h-[55%] max-w-[90%] rounded-[10px] mb-2 object-contain"
                />
              ) : (
                <div className="text-[60px] leading-none mb-2">{activeAd.ad.e}</div>
              )}

              <h2 className="text-[30px] font-bold my-1 leading-tight">{activeAd.ad.n}</h2>
              <div className="text-base mb-1">{activeAd.ad.tag}</div>
              <b className="tabular-nums text-sm">Ad · {adRem}s</b>

              <button
                type="button"
                onClick={handleSkipAd}
                className={`absolute right-2.5 bottom-2.5 bg-black/70 border border-white/55 rounded-[8px] px-3 py-2 text-sm font-medium ${
                  canSkip ? 'hover:bg-black/90 cursor-pointer' : 'opacity-80 cursor-default'
                }`}
              >
                {canSkip
                  ? 'Skip Ad ⏭'
                  : activeAd.ad.skip > 0
                    ? `Skip in ${Math.ceil(activeAd.ad.skip - activeAd.elapsed)}`
                    : 'Not skippable'}
              </button>
            </div>
          )}
        </div>

        <div
          role="slider"
          aria-label="Seek video"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDur)}
          aria-valuenow={Math.floor(clock)}
          tabIndex={0}
          onClick={handleSeek}
          className="h-[10px] py-[2px] cursor-pointer my-[8px] group"
        >
          <div className="relative h-[5px] bg-[#2a2d3d] rounded-[3px] overflow-hidden group-hover:h-[7px] transition-all">
            <div
              className="absolute inset-y-0 left-0 bg-white/25 transition-[width] duration-150"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="relative h-full bg-[#7c3aed] rounded-[3px] transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-[8px] py-2">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Play'}
            className="w-8 h-8 rounded-full bg-[#171a26] flex items-center justify-center hover:bg-[#2a2d3d] shrink-0"
          >
            {playing ? (
              <Pause className="w-4 h-4 fill-white" />
            ) : (
              <Play className="w-4 h-4 fill-white ml-0.5" />
            )}
          </button>
          <b className="flex-1 text-[17px] truncate">{video.t}</b>
          <button
            type="button"
            onClick={() => setSpeedIndex((i) => (i + 1) % SPEED_OPTIONS.length)}
            aria-label={`Playback speed ${playbackRate}x`}
            className="px-2 py-1 rounded-md bg-[#171a26] hover:bg-[#2a2d3d] text-xs font-semibold text-[#a9adbb] hover:text-white tabular-nums shrink-0"
          >
            {playbackRate}x
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="p-1.5 rounded-full hover:bg-white/10 text-[#a9adbb]"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <span className="text-[#a9adbb] text-sm tabular-nums shrink-0">
            {mmss(Math.floor(clock))} / {mmss(Math.round(effectiveDur))}
          </span>
        </div>

        <div className="flex items-center gap-[18px] text-[#dddddd] py-2">
          <button
            type="button"
            onClick={handleLikeClick}
            className="relative flex items-center gap-[7px] active:scale-90 transition-transform"
          >
            {likePulseKey > 0 && (
              <span
                key={`ring-like-${likePulseKey}`}
                aria-hidden="true"
                className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#ef4444]"
              />
            )}
            <Heart
              key={`icon-like-${likePulseKey}`}
              className={`w-5 h-5 ${likePulseKey > 0 ? 'haptic-pop' : ''} ${
                isLiked ? 'fill-[#ef4444] text-[#ef4444]' : 'text-white'
              }`}
            />
            <span className="tabular-nums">{fmt(likeCount)}</span>
          </button>

          <button
            type="button"
            onClick={handleShareClick}
            className="relative flex items-center gap-[7px] active:scale-90 transition-transform"
          >
            {sharePulseKey > 0 && (
              <span
                key={`ring-share-${sharePulseKey}`}
                aria-hidden="true"
                className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#a78bfa]"
              />
            )}
            <Forward
              key={`icon-share-${sharePulseKey}`}
              className={`w-5 h-5 ${sharePulseKey > 0 ? 'haptic-pop text-[#a78bfa]' : ''}`}
            />
            <span>Share</span>
          </button>

          <button
            type="button"
            onClick={handleSaveClick}
            aria-pressed={isSaved}
            aria-label={isSaved ? 'Remove from saved' : 'Save video'}
            className="relative flex items-center gap-[7px] active:scale-90 transition-transform"
          >
            {savePulseKey > 0 && (
              <span
                key={`ring-save-${savePulseKey}`}
                aria-hidden="true"
                className="haptic-ring pointer-events-none absolute -left-1 w-7 h-7 rounded-full border-2 border-[#facc15]"
              />
            )}
            <Bookmark
              key={`icon-save-${savePulseKey}`}
              className={`w-5 h-5 ${savePulseKey > 0 ? 'haptic-pop' : ''} ${
                isSaved ? 'fill-[#facc15] text-[#facc15]' : 'text-white'
              }`}
            />
            <span>{isSaved ? 'Saved' : 'Save'}</span>
          </button>

          <span className="flex items-center gap-[7px] text-[#a78bfa]">
            <MessageCircle className="w-5 h-5" />
            <span className="tabular-nums">{fmt(chatCount)}</span>
          </span>

          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay"
            className="flex items-center gap-1"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onNext(video.id)}
            className="ml-auto flex items-center gap-1.5 font-medium"
          >
            <span>Next</span>
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        <ChatThread
          video={video}
          state={state}
          onAddReply={onAddReply}
          onToggleChatLike={onToggleChatLike}
          onProfile={onProfile}
        />
      </div>
    </div>
  );
}
