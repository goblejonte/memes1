import { Clock, Forward, Heart } from 'lucide-react';
import { fmt, mmss } from '../data/memes';
import { AppState, VideoItem } from '../types';
import { MemeCanvas } from './MemeCanvas';

interface VideoGridProps {
  videos: VideoItem[];
  state: AppState;
  onPlay: (videoId: number) => void;
  emptyText?: string;
}

export function VideoGrid({
  videos,
  state,
  onPlay,
  emptyText = 'No videos yet.',
}: VideoGridProps) {
  if (!videos.length) {
    return <p className="text-[#a9adbb] mt-4">{emptyText}</p>;
  }

  return (
    <div className="grid grid-cols-3 gap-[6px] mt-[10px]">
      {videos.map((v) => {
        const liked = state.l.includes(v.id);
        const likeCount = v.likes + (liked ? 1 : 0);

        return (
          <div
            key={v.id}
            role="button"
            tabIndex={0}
            onClick={() => onPlay(v.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPlay(v.id);
              }
            }}
            className="relative rounded-[12px] overflow-hidden aspect-[3/4] cursor-pointer bg-[#222]"
          >
            <MemeCanvas video={v} className="w-full h-full block object-cover" />

            <span className="absolute left-1.5 top-1.5 bg-black/65 rounded-[12px] px-[6px] py-[2px] text-[11px] font-semibold flex items-center gap-1 tabular-nums">
              <Clock className="w-3 h-3" />
              {mmss(v.dur)}
            </span>

            <span
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[38px] h-[38px] rounded-full bg-black/60 flex items-center justify-center"
            >
              <span className="ml-0.5 border-l-[13px] border-l-white border-y-[8px] border-y-transparent" />
            </span>

            <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />
            <div className="absolute bottom-[6px] left-[6px] right-[6px] flex items-center justify-between text-[11px] font-medium tabular-nums">
              <span className="flex items-center gap-1">
                <Heart className="w-3.5 h-3.5 fill-[#ef4444] text-[#ef4444]" />
                {fmt(likeCount)}
              </span>
              <span className="flex items-center gap-1">
                <Forward className="w-3.5 h-3.5" />
                {fmt(v.shares)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
