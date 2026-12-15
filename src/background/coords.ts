/**
 * Screenshot pixel ↔ page CSS pixel mapping.
 *
 * A screenshot's pixels are not CSS pixels: on a Retina Mac (devicePixelRatio 2) the
 * capture has twice the CSS resolution, and we then downscale it to screenshotMaxWidth.
 * Each screenshot records how its image maps onto the page, so x/y the model reads off
 * the image land on the right element, even after the page scrolled.
 */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShotMapping {
  /** Page CSS coordinates of the image's top-left pixel. */
  originX: number;
  originY: number;
  /** CSS px per image px. */
  scale: number;
  imageWidth: number;
  imageHeight: number;
}

/** Mapping for an image of `imageWidth` px showing the page box `box` (CSS px). */
export function mappingFor(box: Box, imageWidth: number, imageHeight: number): ShotMapping {
  return { originX: box.x, originY: box.y, scale: box.width / Math.max(1, imageWidth), imageWidth, imageHeight };
}

/** Image pixel → page CSS pixel. */
export function imageToPage(m: ShotMapping, x: number, y: number): { x: number; y: number } {
  return { x: m.originX + x * m.scale, y: m.originY + y * m.scale };
}

/** Image box → page CSS box. */
export function imageBoxToPage(m: ShotMapping, b: Box): Box {
  const p = imageToPage(m, b.x, b.y);
  return { x: p.x, y: p.y, width: b.width * m.scale, height: b.height * m.scale };
}

/** Clamp a viewport CSS box to the viewport (crops can't extend past the capture). */
export function clampToViewport(b: Box, vw: number, vh: number): Box {
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  return { x, y, width: Math.max(1, Math.min(vw, b.x + b.width) - x), height: Math.max(1, Math.min(vh, b.y + b.height) - y) };
}

/** Viewport CSS box → device-pixel crop of a capture whose width is `bitmapWidth`. */
export function toDeviceCrop(b: Box, viewportWidth: number, bitmapWidth: number): Box {
  const r = bitmapWidth / Math.max(1, viewportWidth); // real device px per CSS px (DPR × zoom)
  return { x: b.x * r, y: b.y * r, width: b.width * r, height: b.height * r };
}

/** The newest screenshot mapping per tab: x/y in tools refer to that image. */
const latest = new Map<number, ShotMapping>();
export const setShotMapping = (tabId: number, m: ShotMapping) => void latest.set(tabId, m);
export const getShotMapping = (tabId: number) => latest.get(tabId);
export const clearShotMapping = (tabId: number) => void latest.delete(tabId);
