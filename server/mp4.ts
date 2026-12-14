import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { CATS, SEED_VIDEOS } from '../src/data/memes.ts';
import { UPLOADS_DIR } from './db.ts';

const execFileAsync = promisify(execFile);

export const SEED_MP4_DIR = path.resolve(process.cwd(), 'data', 'seed_mp4');
fs.mkdirSync(SEED_MP4_DIR, { recursive: true });

const FONT_FILE = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf';
const inFlightSeedJobs = new Map<number, Promise<string>>();

function cleanAsciiForDrawtext(raw: string, fallback: string): string {
  const ascii = raw
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const text = ascii || fallback;
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%');
}

export async function ensureSeedMp4(videoId: number): Promise<string | null> {
  const seed = SEED_VIDEOS.find((v) => v.id === videoId);
  if (!seed) return null;

  const staticPath = path.resolve(process.cwd(), 'public', 'seed-mp4', `seed_${videoId}.mp4`);
  if (fs.existsSync(staticPath) && fs.statSync(staticPath).size > 1024) {
    return staticPath;
  }

  const outPath = path.resolve(SEED_MP4_DIR, `seed_${videoId}.mp4`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
    return outPath;
  }

  const existingJob = inFlightSeedJobs.get(videoId);
  if (existingJob) {
    return existingJob;
  }

  const job = (async () => {
    const tmpPath = path.resolve(SEED_MP4_DIR, `seed_${videoId}.${Date.now()}.tmp.mp4`);
    const cat = CATS[seed.c] || CATS[11];
    const primaryColor = cat.gradient[0] || '#7c3aed';
    const secondaryColor = cat.gradient[1] || '#1e1b4b';
    const isPortrait = seed.aspectRatio === '9:16';
    const width = isPortrait ? 360 : 640;
    const height = isPortrait ? 640 : 360;
    const size = `${width}x${height}`;
    const dur = Math.max(4, Math.min(12, seed.dur || 8));

    const catLabel = cleanAsciiForDrawtext(cat.name, 'TRENDING MEMES');
    const overlayLabel = cleanAsciiForDrawtext(seed.text || cat.overlayText, 'MEME CLIP');
    const titleLabel = cleanAsciiForDrawtext(seed.t, 'MEMES.COM');

    const baseFreq = 196 + ((videoId % 6) * 32);
    const fifthFreq = Math.round(baseFreq * 1.5);
    const audioExpr = `0.07*sin(2*PI*${baseFreq}*t)*lt(mod(t,0.5),0.14)+0.05*sin(2*PI*${fifthFreq}*t)*lt(mod(t+0.25,0.5),0.14)`;

    const catFontSize = isPortrait ? 18 : 20;
    const overlayFontSize = isPortrait ? 30 : 38;
    const titleFontSize = isPortrait ? 20 : 22;

    const panelY = Math.round(height * 0.42);
    const panelH = height - panelY;
    const accentX = Math.round(width * 0.12);
    const accentY = Math.round(height * 0.14);
    const accentW = Math.round(width * 0.76);

    const vf = [
      `drawbox=x=0:y=${panelY}:w=${width}:h=${panelH}:color=${secondaryColor}@0.45:t=fill`,
      `drawbox=x='mod(t*220,iw+140)-140':y=0:w=96:h=ih:color=white@0.12:t=fill`,
      `drawbox=x=${accentX}:y=${accentY}:w=${accentW}:h=4:color=#fde047@0.75:t=fill`,
      `drawtext=fontfile=${FONT_FILE}:text='${catLabel}':fontsize=${catFontSize}:fontcolor=white@0.9:x=(w-text_w)/2:y=${isPortrait ? 58 : 34}`,
      `drawtext=fontfile=${FONT_FILE}:text='${overlayLabel}':fontsize=${overlayFontSize}:fontcolor=#fde047:borderw=4:bordercolor=black:x=(w-text_w)/2:y='(h-text_h)/2+8*sin(t*4)'`,
      `drawtext=fontfile=${FONT_FILE}:text='${titleLabel}':fontsize=${titleFontSize}:fontcolor=white:borderw=2:bordercolor=black:x=(w-text_w)/2:y=h-${isPortrait ? 88 : 54}`,
    ].join(',');

    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=${primaryColor}:s=${size}:d=${dur}:r=24`,
        '-f',
        'lavfi',
        '-i',
        `aevalsrc=exprs='${audioExpr}':s=44100:d=${dur}`,
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'fastdecode',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-movflags',
        '+faststart',
        tmpPath,
      ]);
      fs.renameSync(tmpPath, outPath);
      return outPath;
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup error
        }
      }
      throw err;
    } finally {
      inFlightSeedJobs.delete(videoId);
    }
  })();

  inFlightSeedJobs.set(videoId, job);
  return job;
}

export async function normalizeUploadToMp4(inputPath: string, filenameBase: string): Promise<string> {
  const outName = `${filenameBase}.mp4`;
  const outPath = path.resolve(UPLOADS_DIR, outName);
  const tmpPath = path.resolve(UPLOADS_DIR, `${filenameBase}.transcode.tmp.mp4`);

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        inputPath,
        '-t',
        '60',
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-vf',
        "scale='min(1280,iw)':-2,format=yuv420p",
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-movflags',
        '+faststart',
        tmpPath,
      ],
      { timeout: 45000 }
    );
    fs.renameSync(tmpPath, outPath);
    if (inputPath !== outPath && fs.existsSync(inputPath)) {
      fs.unlinkSync(inputPath);
    }
    return `/uploads/${outName}`;
  } catch {
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    return `/uploads/${path.basename(inputPath)}`;
  }
}

export function streamMp4WithRange(
  req: Request,
  res: Response,
  filePath: string,
  downloadFilename?: string
) {
  const stat = fs.statSync(filePath);
  const total = stat.size;

  const lower = filePath.toLowerCase();
  const mime = lower.endsWith('.webm')
    ? 'video/webm'
    : lower.endsWith('.mov')
      ? 'video/quicktime'
      : lower.endsWith('.ogv')
        ? 'video/ogg'
        : 'video/mp4';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');

  if (downloadFilename) {
    const safeName = downloadFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  }

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = Number.parseInt(parts[0] || '0', 10);
    const requestedEnd = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;
    const end = Math.min(total - 1, Number.isFinite(requestedEnd) ? requestedEnd : total - 1);

    if (!Number.isFinite(start) || start < 0 || start >= total || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(chunkSize));

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(total));
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
}

export function prewarmSeedMp4s(ids: number[]) {
  void (async () => {
    for (const id of ids) {
      try {
        await ensureSeedMp4(id);
      } catch {
        // ignore background prewarm failure
      }
    }
  })();
}
