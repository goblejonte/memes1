import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';

export const MAX_INPUT_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_UPLOAD_VIDEO_BYTES = 10 * 1024 * 1024; // 10 MB
export const SMALL_MP4_BYPASS_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_DURATION_SECONDS = 60;

const MAX_SHORTER_SIDE_PX = 480;
const TARGET_VIDEO_BITRATE = 1_000_000; // ~1 Mbps
const TARGET_AUDIO_BITRATE = 96_000;

const PROBE_TIMEOUT_MS = 12_000;
const INIT_TIMEOUT_MS = 15_000;
const STALL_TIMEOUT_MS = 20_000;
const TOTAL_COMPRESS_TIMEOUT_MS = 90_000;

export class VideoCompressionCanceledError extends Error {
  constructor(message = 'Video compression cancelled.') {
    super(message);
    this.name = 'VideoCompressionCanceledError';
  }
}

class CompressionTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CompressionTimeoutError';
  }
}

export interface PreparedVideoResult {
  file: File;
  compressed: boolean;
  usedOriginal: boolean;
  notice?: string;
}

export interface ProbedVideoMetadata {
  duration: number;
  width: number;
  height: number;
}

function normalizedMime(file: File): string {
  return (file.type || '').split(';')[0].trim().toLowerCase();
}

export function isMp4File(file: File): boolean {
  const mime = normalizedMime(file);
  if (mime === 'video/mp4' || mime === 'video/x-m4v') {
    return true;
  }
  return !mime && /\.(mp4|m4v)$/i.test(file.name);
}

export function isOriginalUploadEligible(file: File): boolean {
  if (file.size <= 0 || file.size > MAX_UPLOAD_VIDEO_BYTES) {
    return false;
  }
  const mime = normalizedMime(file);
  if (mime === 'video/mp4' || mime === 'video/webm') {
    return true;
  }
  return !mime && /\.(mp4|webm)$/i.test(file.name);
}

function withCleanVideoMime(file: File): File {
  const mime = normalizedMime(file);
  if (mime === 'video/mp4' || mime === 'video/webm') {
    return file;
  }
  const inferred = /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4';
  return new File([file], file.name, { type: inferred, lastModified: file.lastModified });
}

function toMp4FileName(originalName: string): string {
  const base = originalName.replace(/\.[^/.]+$/, '').trim() || 'video';
  return `${base}.mp4`;
}

function hasWebCodecsSupport(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
}

export function isCancelError(err: unknown): boolean {
  return (
    err instanceof VideoCompressionCanceledError ||
    err instanceof ConversionCanceledError ||
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function withStepTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new VideoCompressionCanceledError());
      return;
    }

    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new VideoCompressionCanceledError());
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(new CompressionTimeoutError(timeoutMessage));
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function probeVideoMetadata(
  file: File,
  timeoutMs = 10_000
): Promise<ProbedVideoMetadata | null> {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });

  try {
    const track = await withStepTimeout(
      input.getPrimaryVideoTrack(),
      timeoutMs,
      'Timed out reading video metadata.'
    );
    if (!track) return null;

    const [duration, width, height] = await withStepTimeout(
      Promise.all([
        input.computeDuration(),
        track.getDisplayWidth(),
        track.getDisplayHeight(),
      ]),
      timeoutMs,
      'Timed out reading video duration.'
    );

    if (!Number.isFinite(duration) || duration <= 0 || width <= 0 || height <= 0) {
      return null;
    }
    return { duration, width, height };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

function handleFallbackOrThrow(file: File, reason: string): PreparedVideoResult {
  if (isOriginalUploadEligible(file)) {
    return {
      file: withCleanVideoMime(file),
      compressed: false,
      usedOriginal: true,
      notice: `${reason} Uploading original video instead.`,
    };
  }
  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
  throw new Error(
    `${reason} Without compression, only MP4 or WebM videos 10 MB or smaller can be uploaded (this file is ${sizeMb} MB).`
  );
}

export async function prepareVideoForUpload(
  file: File,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
  }
): Promise<PreparedVideoResult> {
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  if (signal?.aborted) {
    throw new VideoCompressionCanceledError();
  }

  if (file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > MAX_INPUT_VIDEO_BYTES) {
    throw new Error('Original video must be 100 MB or smaller.');
  }

  // Upload already-small MP4 files directly without re-encoding.
  if (isMp4File(file) && file.size <= SMALL_MP4_BYPASS_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      file: withCleanVideoMime(file),
      compressed: false,
      usedOriginal: true,
      notice: `Small MP4 (${sizeMb} MB) — uploading without compression.`,
    };
  }

  if (!hasWebCodecsSupport()) {
    return handleFallbackOrThrow(
      file,
      'Video compression is not supported in this browser.'
    );
  }

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });

  let conversion: Conversion | null = null;
  let abortedBySignal = false;
  let timedOutReason: string | null = null;

  const abortHandler = () => {
    abortedBySignal = true;
    if (conversion) {
      void conversion.cancel();
    }
  };
  signal?.addEventListener('abort', abortHandler, { once: true });

  try {
    const videoTrack = await withStepTimeout(
      input.getPrimaryVideoTrack(),
      PROBE_TIMEOUT_MS,
      'Timed out reading video track.',
      signal
    );
    if (!videoTrack) {
      return handleFallbackOrThrow(file, 'No readable video track found for compression.');
    }

    const canDecodeVideo = await withStepTimeout(
      videoTrack.canDecode(),
      PROBE_TIMEOUT_MS,
      'Timed out checking video decoder.',
      signal
    );
    if (!canDecodeVideo) {
      return handleFallbackOrThrow(file, 'This browser cannot decode that video codec.');
    }

    const [displayWidth, displayHeight, audioTracks] = await withStepTimeout(
      Promise.all([
        videoTrack.getDisplayWidth(),
        videoTrack.getDisplayHeight(),
        input.getAudioTracks(),
      ]),
      PROBE_TIMEOUT_MS,
      'Timed out inspecting video dimensions.',
      signal
    );

    if (signal?.aborted || abortedBySignal) {
      throw new VideoCompressionCanceledError();
    }

    const hasInputAudio = audioTracks.length > 0;
    const shorterSide = Math.min(displayWidth, displayHeight);
    const resizeOptions: { width?: number; height?: number } = {};
    if (shorterSide > MAX_SHORTER_SIDE_PX) {
      if (displayWidth <= displayHeight) {
        resizeOptions.width = MAX_SHORTER_SIDE_PX;
      } else {
        resizeOptions.height = MAX_SHORTER_SIDE_PX;
      }
    }

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    conversion = await withStepTimeout(
      Conversion.init({
        input,
        output,
        tracks: 'primary',
        showWarnings: false,
        video: {
          codec: 'avc',
          bitrate: TARGET_VIDEO_BITRATE,
          forceTranscode: true,
          allowTransformationMetadata: false,
          ...resizeOptions,
        },
        audio: hasInputAudio
          ? {
              codec: 'aac',
              bitrate: TARGET_AUDIO_BITRATE,
              forceTranscode: true,
            }
          : undefined,
      }),
      INIT_TIMEOUT_MS,
      'Timed out initializing video compressor.',
      signal
    );

    if (signal?.aborted || abortedBySignal) {
      await conversion.cancel();
      throw new VideoCompressionCanceledError();
    }

    const utilizedVideo = conversion.utilizedTracks.some((t) => t.isVideoTrack());
    const utilizedAudio = conversion.utilizedTracks.some((t) => t.isAudioTrack());

    if (!conversion.isValid || !utilizedVideo || (hasInputAudio && !utilizedAudio)) {
      return handleFallbackOrThrow(
        file,
        'Browser video compression (H.264/AAC MP4) is unavailable for this clip.'
      );
    }

    await new Promise<void>((resolve, reject) => {
      const activeConversion = conversion!;
      let settled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let totalTimer: ReturnType<typeof setTimeout> | null = null;

      const clearTimers = () => {
        if (stallTimer) clearTimeout(stallTimer);
        if (totalTimer) clearTimeout(totalTimer);
      };

      const failWithTimeout = (reason: string) => {
        if (settled) return;
        settled = true;
        timedOutReason = reason;
        clearTimers();
        void activeConversion.cancel().catch(() => {});
        reject(new CompressionTimeoutError(reason));
      };

      const resetStallTimer = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          failWithTimeout('Video compression stalled in this browser.');
        }, STALL_TIMEOUT_MS);
      };

      totalTimer = setTimeout(() => {
        failWithTimeout('Video compression timed out.');
      }, TOTAL_COMPRESS_TIMEOUT_MS);

      resetStallTimer();

      activeConversion.onProgress = (progress) => {
        if (settled) return;
        resetStallTimer();
        onProgress?.(Math.min(1, Math.max(0, progress)));
      };

      activeConversion.execute().then(
        () => {
          if (settled) return;
          settled = true;
          clearTimers();
          resolve();
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimers();
          reject(err);
        }
      );
    });

    if (signal?.aborted || abortedBySignal) {
      throw new VideoCompressionCanceledError();
    }

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0) {
      return handleFallbackOrThrow(file, 'Video compression produced an empty output.');
    }

    const compressedFile = new File([buffer], toMp4FileName(file.name), {
      type: 'video/mp4',
    });

    // If compressed output is larger than the original, keep the original when it meets format & size rules.
    if (compressedFile.size > file.size && isOriginalUploadEligible(file)) {
      return {
        file: withCleanVideoMime(file),
        compressed: false,
        usedOriginal: true,
        notice: 'Original file was already smaller — uploading original video.',
      };
    }

    if (compressedFile.size > MAX_UPLOAD_VIDEO_BYTES) {
      if (isOriginalUploadEligible(file)) {
        return {
          file: withCleanVideoMime(file),
          compressed: false,
          usedOriginal: true,
        };
      }
      const compressedMb = (compressedFile.size / (1024 * 1024)).toFixed(1);
      throw new Error(
        `Compressed video is ${compressedMb} MB, which exceeds the 10 MB upload limit. Please try a shorter clip.`
      );
    }

    return {
      file: compressedFile,
      compressed: true,
      usedOriginal: false,
    };
  } catch (err) {
    if (timedOutReason) {
      return handleFallbackOrThrow(file, timedOutReason);
    }
    if (err instanceof CompressionTimeoutError) {
      return handleFallbackOrThrow(file, err.message);
    }
    if (signal?.aborted || abortedBySignal || isCancelError(err)) {
      throw new VideoCompressionCanceledError();
    }
    if (
      err instanceof Error &&
      (err.message.includes('10 MB') || err.message.includes('100 MB'))
    ) {
      throw err;
    }
    return handleFallbackOrThrow(
      file,
      'Video compression failed in this browser.'
    );
  } finally {
    signal?.removeEventListener('abort', abortHandler);
    input.dispose();
  }
}
