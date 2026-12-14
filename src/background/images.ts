import type { ToolImage } from '../tools/types';

export function base64FromBytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function bytesFromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function blobFromDataUrl(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Downscale (never upscale) and re-encode as JPEG, optionally cropping first (device px).
 * Runs in the service worker via OffscreenCanvas.
 */
export async function encodeJpeg(src: Blob, maxWidth: number, quality = 0.75, crop?: Crop): Promise<ToolImage> {
  const bitmap = await createImageBitmap(src);
  try {
    const sx = Math.max(0, Math.round(crop?.x ?? 0));
    const sy = Math.max(0, Math.round(crop?.y ?? 0));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(crop?.width ?? bitmap.width)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(crop?.height ?? bitmap.height)));
    const scale = Math.min(1, maxWidth / sw);
    const width = Math.max(1, Math.round(sw * scale));
    const height = Math.max(1, Math.round(sh * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return { mimeType: 'image/jpeg', data: base64FromBytes(new Uint8Array(await blob.arrayBuffer())), width, height };
  } finally {
    bitmap.close();
  }
}

export const toDataUrl = (img: ToolImage): string => `data:${img.mimeType};base64,${img.data}`;
