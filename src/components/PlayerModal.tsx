import { useEffect, useRef, useState } from 'react';
import { Check, Forward, Heart, MessageCircle, Pause, Play, RotateCcw, SkipForward, UserPlus, Volume2, VolumeX, X } from 'lucide-react';
import { buildDefaultChats, DEFAULT_ADS, drawMemeFrame, fmt, mmss, resolveCreator } from '../data/memes';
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
  onShare: (videoId: number) => void;
  onNext: (videoId: number) => void;
  onAdEvent: (event: 'imp' | 'done' | 'skip', orderId?: string) => void;
  onAddReply: (videoId: number, parentId: string | null, text: string) => void;
  onToggleChatLike: (messageId: string) => void;
}

export function PlayerModal({
  video,
  state,
  onClose,
  onProfile,
  onFollow,
  onLike,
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
  const likeCount = video.likes + (isLiked ? 1 : 0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [clock, setClock] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [activeAd, setActiveAd] = useState<{ ad: AdItem; elapsed: number } | null>(null);

  // Mutable ref for smooth 60fps requestAnimationFrame loop
  const engineRef = useRef({
    playing: true,
    clock: 0,
    adDone: false,
    ad: null as { ad: AdItem; elapsed: number } | null,
    lastTs: performance.now(),
  });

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
    setPlaying(true);
    setActiveAd(null);

    if (video.file && videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.play().catch(() => {});
    }
  }, [video.id, video.file]);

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
          if (eng.playing && video.file && videoRef.current) {
            videoRef.current.play().catch(() => {});
          }
        }
      } else if (eng.playing) {
        if (video.file && videoRef.current) {
          eng.clock = videoRef.current.currentTime;
          if (videoRef.current.ended) {
            eng.playing = false;
            eng.clock = video.dur;
            setPlaying(false);
          }
        } else {
          eng.clock += dt;
          if (canvasRef.current) {
            drawMemeFrame(canvasRef.current, video, eng.clock, true);
          }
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
          if (video.file && videoRef.current) {
            videoRef.current.pause();
          }
          onAdEvent('imp', picked.orderId);
        }

        if (eng.clock >= video.dur) {
          eng.playing = false;
          eng.clock = video.dur;
          setPlaying(false);
          if (video.file && videoRef.current) {
            videoRef.current.pause();
          }
        }

        setClock(eng.clock);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [video, creator.key, state.ads, onAdEvent]);

  const togglePlay = () => {
    const eng = engineRef.current;
    if (eng.ad) return;
    eng.playing = !eng.playing;
    eng.lastTs = performance.now();
    setPlaying(eng.playing);
    if (video.file && videoRef.current) {
      if (eng.playing) videoRef.current.play().catch(() => {});
      else videoRef.current.pause();
    }
  };

  const handleReplay = () => {
    const eng = engineRef.current;
    if (eng.ad) return;
    eng.clock = 0;
    eng.playing = true;
    eng.lastTs = performance.now();
    setClock(0);
    setPlaying(true);
    if (video.file && videoRef.current) {
      videoRef.current.currentTime = 0;
      videoRef.current.play().catch(() => {});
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
    if (eng.playing && video.file && videoRef.current) {
      videoRef.current.play().catch(() => {});
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const eng = engineRef.current;
    if (eng.ad) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const nextSec = ratio * video.dur;
    eng.clock = nextSec;
    eng.lastTs = performance.now();
    setClock(nextSec);
    if (video.file && videoRef.current) {
      videoRef.current.currentTime = nextSec;
    } else if (canvasRef.current) {
      drawMemeFrame(canvasRef.current, video, nextSec, true);
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
  };

  const progressPct = Math.min(100, (clock / Math.max(1, video.dur)) * 100);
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
            }
          }}
          className="relative bg-black rounded-[14px] overflow-hidden cursor-pointer select-none"
        >
          {video.file ? (
            <video
              ref={videoRef}
              src={video.url}
              muted={muted}
              playsInline
              className={
                video.aspectRatio === '9:16'
                  ? 'aspect-[9/16] max-h-[60vh] mx-auto block bg-black object-cover'
                  : 'aspect-[16/9] w-full max-h-[60vh] block bg-black object-cover'
              }
            />
          ) : (
            <canvas
              ref={canvasRef}
              width={video.aspectRatio === '9:16' ? 360 : 640}
              height={video.aspectRatio === '9:16' ? 640 : 360}
              className={
                video.aspectRatio === '9:16'
                  ? 'aspect-[9/16] max-h-[60vh] mx-auto block bg-black object-contain'
                  : 'aspect-[16/9] w-full max-h-[60vh] block bg-black object-contain'
              }
            />
          )}

          {!playing && !activeAd && (
            <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
              <div className="w-14 h-14 rounded-full bg-black/75 flex items-center justify-center">
                <span className="ml-1 border-l-[18px] border-l-white border-y-[11px] border-y-transparent" />
              </div>
            </div>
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
          aria-valuemax={video.dur}
          aria-valuenow={Math.floor(clock)}
          tabIndex={0}
          onClick={handleSeek}
          className="h-[8px] py-[1.5px] cursor-pointer my-[8px] group"
        >
          <div className="h-[5px] bg-[#333] rounded-[3px] overflow-hidden group-hover:h-[6px] transition-all">
            <div
              className="h-full bg-[#7c3aed] rounded-[3px] transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-[10px] py-2">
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
            onClick={toggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="p-1.5 rounded-full hover:bg-white/10 text-[#a9adbb]"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <span className="text-[#a9adbb] text-sm tabular-nums">
            {mmss(Math.floor(clock))} / {mmss(video.dur)}
          </span>
        </div>

        <div className="flex items-center gap-[22px] text-[#dddddd] py-2">
          <button
            type="button"
            onClick={() => onLike(video.id)}
            className="flex items-center gap-[7px]"
          >
            <Heart
              className={`w-5 h-5 ${isLiked ? 'fill-[#ef4444] text-[#ef4444]' : 'text-white'}`}
            />
            <span className="tabular-nums">{fmt(likeCount)}</span>
          </button>

          <button
            type="button"
            onClick={() => onShare(video.id)}
            className="flex items-center gap-[7px]"
          >
            <Forward className="w-5 h-5" />
            <span>Share</span>
          </button>

          <span className="flex items-center gap-[7px] text-[#a78bfa]">
            <MessageCircle className="w-5 h-5" />
            <span className="tabular-nums">{fmt(chatCount)}</span>
          </span>

          <button
            type="button"
            onClick={handleReplay}
            className="flex items-center gap-[7px]"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Replay</span>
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
