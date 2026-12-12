import { useEffect, useRef, useState } from 'react';
import { drawMemeFrame } from '../data/memes';
import { VideoItem } from '../types';

interface MemeCanvasProps {
  video: VideoItem;
  className?: string;
  autoPlay?: boolean;
  onProgress?: (pct: number) => void;
}

export function MemeCanvas({
  video,
  className = 'w-full h-full block object-cover',
  autoPlay = true,
  onProgress,
}: MemeCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [inView, setInView] = useState(false);

  // Observe visibility so only on-screen videos play smoothly
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(Boolean(entries[0]?.isIntersecting));
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Uploaded video inline playback
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !video.file || !video.url) return;
    if (autoPlay && inView) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [autoPlay, inView, video.file, video.url]);

  // Canvas meme inline playback
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || video.file) return;

    drawMemeFrame(canvas, video, 0, false);

    if (!autoPlay || !inView) return;

    let rafId = 0;
    const start = performance.now();
    let lastDraw = 0;

    const loop = (now: number) => {
      if (now - lastDraw >= 33) {
        lastDraw = now;
        const elapsed = ((now - start) / 1000) % Math.max(1, video.dur);
        drawMemeFrame(canvas, video, elapsed, false);
        if (onProgress) {
          onProgress((elapsed / Math.max(1, video.dur)) * 100);
        }
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [autoPlay, inView, video, onProgress]);

  if (video.file && video.url) {
    return (
      <div ref={containerRef} className="w-full h-full">
        <video
          ref={videoRef}
          src={video.url}
          poster={video.thumb}
          muted
          loop
          playsInline
          onTimeUpdate={(e) => {
            if (onProgress && e.currentTarget.duration) {
              onProgress((e.currentTarget.currentTime / e.currentTarget.duration) * 100);
            }
          }}
          className={className}
        />
      </div>
    );
  }

  if (video.thumb) {
    return (
      <div ref={containerRef} className="w-full h-full">
        <img
          src={video.thumb}
          alt={video.t}
          referrerPolicy="no-referrer"
          className={className}
        />
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full h-full">
      <canvas
        ref={canvasRef}
        width={640}
        height={280}
        className={className}
      />
    </div>
  );
}
