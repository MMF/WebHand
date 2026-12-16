/**
 * record_gif: frames before and after each agent action, encoded as an animated GIF
 * (gifenc, per-frame palette) with a caption bar saying what happened.
 */
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { CdpSession } from './cdp';
import { base64FromBytes, blobFromDataUrl } from './images';

interface Frame {
  jpeg: string;
  caption: string;
  delay: number;
}

const MAX_FRAMES = 120;
const WIDTH = 640;

export class GifRecorder {
  private frames: Frame[] | null = null;

  get active(): boolean {
    return this.frames !== null;
  }

  start(): void {
    this.frames = [];
  }

  /** Capture the tab now (without touching the screenshot→click coordinate mapping). */
  async frame(tabId: number, caption: string, delay: number): Promise<void> {
    if (!this.frames || this.frames.length >= MAX_FRAMES) return;
    try {
      const s = CdpSession.get(tabId);
      if (s.dialog) return; // a frozen page renders nothing
      const r = await s.send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
      this.frames.push({ jpeg: r.data, caption, delay });
    } catch {
      /* tab gone or capture refused: skip the frame */
    }
  }

  async stop(filename?: string): Promise<{ name: string; dataUrl: string; frames: number; bytes: number } | null> {
    const frames = this.frames;
    this.frames = null;
    if (!frames?.length) return null;
    const enc = GIFEncoder();
    let w = 0;
    let h = 0;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i] as Frame;
      const bmp = await createImageBitmap(await blobFromDataUrl(`data:image/jpeg;base64,${f.jpeg}`));
      if (!w) {
        w = Math.min(WIDTH, bmp.width);
        h = Math.round((bmp.height * w) / bmp.width);
      }
      const bar = 26;
      const canvas = new OffscreenCanvas(w, h + bar);
      const g = canvas.getContext('2d');
      if (!g) continue;
      g.drawImage(bmp, 0, 0, w, h);
      g.fillStyle = '#1e1b4b';
      g.fillRect(0, h, w, bar);
      g.fillStyle = '#ffffff';
      g.font = '13px system-ui, sans-serif';
      g.textBaseline = 'middle';
      g.fillText(f.caption.slice(0, 90), 8, h + bar / 2);
      const { data } = g.getImageData(0, 0, w, h + bar);
      const palette = quantize(data, 256);
      enc.writeFrame(applyPalette(data, palette), w, h + bar, { palette, delay: i === frames.length - 1 ? 2500 : f.delay, ...(i === 0 ? { repeat: 0 } : {}) });
    }
    enc.finish();
    const bytes = enc.bytes();
    const name = (filename?.replace(/[\\/:*?"<>|]+/g, '_') || `webhand-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`).replace(/(\.gif)?$/i, '.gif');
    return { name, dataUrl: `data:image/gif;base64,${base64FromBytes(bytes)}`, frames: frames.length, bytes: bytes.length };
  }
}
