import { motion } from 'motion/react';

interface DisclaimerBannerProps {
  compact?: boolean;
}

export function DisclaimerBanner({ compact = false }: DisclaimerBannerProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      role="note"
      aria-label="Posting disclaimer: Post only the funniest"
      className={`disclaimer-glow relative overflow-hidden rounded-[14px] bg-[#171a26] border border-[#7c3aed]/60 ${
        compact ? 'py-2 px-3 mb-3' : 'py-2.5 px-3 mt-2 mb-1'
      }`}
    >
      <div className="flex items-center gap-2 overflow-hidden">
        <motion.span
          aria-hidden="true"
          animate={{ scale: [1, 1.18, 1], rotate: [0, -6, 6, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
          className="text-base shrink-0 leading-none"
        >
          😂
        </motion.span>

        <div className="flex-1 overflow-hidden">
          <div className="disclaimer-track items-center whitespace-nowrap font-extrabold text-[13px] tracking-wide uppercase">
            <span className="pr-8">
              <span className="text-[#facc15]">DISCLAIMER:</span>{' '}
              <span className="text-white">POST ONLY THE FUNNIEST!</span>
              <span className="text-[#a78bfa] ml-2">★</span>
            </span>
            <span className="pr-8" aria-hidden="true">
              <span className="text-[#facc15]">DISCLAIMER:</span>{' '}
              <span className="text-white">POST ONLY THE FUNNIEST!</span>
              <span className="text-[#a78bfa] ml-2">★</span>
            </span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
