import { spawn } from 'child_process';
import { writeFile, readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';

/**
 * Convert a browser recording (Chrome records audio/webm;codecs=opus, which WhatsApp rejects)
 * to OGG/Opus mono — the format WhatsApp plays as a voice note.
 */
export async function toWhatsAppVoiceNote(input: Buffer): Promise<Buffer> {
  // ffmpeg-static exports the binary path (CommonJS default export).
  const mod = (await import('ffmpeg-static')) as unknown as { default?: string } | string;
  const ffmpegPath = typeof mod === 'string' ? mod : mod.default;
  if (!ffmpegPath) throw new Error('ffmpeg is not available on this server');

  const id = randomUUID();
  const inPath = join(tmpdir(), `${id}.in`);
  const outPath = join(tmpdir(), `${id}.ogg`);
  await writeFile(inPath, input);
  try {
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(ffmpegPath, ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', outPath]);
      let stderr = '';
      proc.stderr.on('data', d => { stderr += String(d); });
      const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('Voice note conversion timed out')); }, 60_000);
      proc.on('error', err => { clearTimeout(timer); reject(err); });
      proc.on('close', code => {
        clearTimeout(timer);
        code === 0 ? resolve() : reject(new Error(`Voice note conversion failed: ${stderr.slice(-300)}`));
      });
    });
    return await readFile(outPath);
  } finally {
    await unlink(inPath).catch(() => {});
    await unlink(outPath).catch(() => {});
  }
}
