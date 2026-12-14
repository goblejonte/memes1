import { useCallback, useEffect, useRef, useState } from 'react';
import { VideoItem } from '../types';

interface MemeCanvasProps {
  video: VideoItem;
  className?: string;
  autoPlay?: boolean;
  muted?: boolean;
  onProgress?: (pct: number) => void;
}

export function MemeCanvas({
  video,
  className = 'w-full h-full block object-cover',
  autoPlay = true,
  muted = true,
  onProgress,
}: MemeCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const retryCountRef = useRef(0);
  const [inView, setInView] = useState(false);

  const videoSrc = video.url || `/api/videos/${video.id}/mp4`;

  const playSafely = useCallback((vid: HTMLVideoElement) => {
    const promise = vid.play();
    if (promise && typeof promise.catch === 'function') {
      promise.catch((err: unknown) => {
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: string }).name) : '';
        if (name === 'NotAllowedError' && !vid.muted) {
          vid.muted = true;
          vid.play().catch(() => {});
        }
      });
    }
  }, []);

  // Observe visibility so on-screen MP4 videos always play smoothly
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.2 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset retry count when video source changes
  useEffect(() => {
    retryCountRef.current = 0;
  }, [videoSrc]);

  // Keep video element mute state synced
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = muted;
  }, [muted]);

  // Play or pause real MP4 based on autoPlay + viewport visibility
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (autoPlay && inView) {
      playSafely(vid);
    } else {
      vid.pause();
    }
  }, [autoPlay, inView, playSafely, videoSrc]);

  return (
    <div ref={containerRef} className="w-full h-full bg-black">
      <video
        ref={videoRef}
        src={videoSrc}
        poster={video.thumb}
        muted={muted}
        autoPlay={autoPlay && inView}
        loop
        playsInline
        preload={inView ? 'auto' : 'metadata'}
        onLoadedData={(e) => {
          if (autoPlay && inView && e.currentTarget.paused) {
            playSafely(e.currentTarget);
          }
        }}
        onCanPlay={(e) => {
          if (autoPlay && inView && e.currentTarget.paused) {
            playSafely(e.currentTarget);
          }
        }}
        onError={(e) => {
          const vid = e.currentTarget;
          if (retryCountRef.current < 2) {
            retryCountRef.current += 1;
            setTimeout(() => {
              vid.load();
              if (autoPlay && inView) {
                playSafely(vid);
              }
            }, 450 * retryCountRef.current);
          }
        }}
        onTimeUpdate={(e) => {
          if (onProgress && e.currentTarget.duration && Number.isFinite(e.currentTarget.duration)) {
            onProgress((e.currentTarget.currentTime / e.currentTarget.duration) * 100);
          }
        }}
        className={className}
      />
    </div>
  );
}
