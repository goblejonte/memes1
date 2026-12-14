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
export const MAX_VIDEO_DURATION_SECONDS = 60;
const MAX_SHORTER_SIDE_PX = 480;
const TARGET_VIDEO_BITRATE = 1_000_000; // ~1 Mbps
const TARGET_AUDIO_BITRATE = 96_000;

export class VideoCompressionCanceledError extends Error {
  constructor(message = 'Video compression cancelled.') {
    super(message);
    this.name = 'VideoCompressionCanceledError';
  }
}

export interface PreparedVideoResult {
  file: File;
  compressed: boolean;
  usedOriginal: boolean;
  notice?: string;
}

function normalizedMime(file: File): string {
  return (file.type || '').split(';')[0].trim().toLowerCase();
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

  const abortHandler = () => {
    abortedBySignal = true;
    if (conversion) {
      void conversion.cancel();
    }
  };
  signal?.addEventListener('abort', abortHandler, { once: true });

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      return handleFallbackOrThrow(file, 'No readable video track found for compression.');
    }

    const canDecodeVideo = await videoTrack.canDecode();
    if (!canDecodeVideo) {
      return handleFallbackOrThrow(file, 'This browser cannot decode that video codec.');
    }

    const [displayWidth, displayHeight, audioTracks] = await Promise.all([
      videoTrack.getDisplayWidth(),
      videoTrack.getDisplayHeight(),
      input.getAudioTracks(),
    ]);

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

    conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      showWarnings: false,
      video: {
        codec: 'avc',
        bitrate: TARGET_VIDEO_BITRATE,
        forceTranscode: true,
        // Bake any camera rotation/flip directly into output pixels so playback orientation stays upright.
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
    });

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

    conversion.onProgress = (progress) => {
      onProgress?.(Math.min(1, Math.max(0, progress)));
    };

    await conversion.execute();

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
