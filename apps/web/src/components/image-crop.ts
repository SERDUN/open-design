export interface CropPoint { x: number; y: number }
export interface CropRegion { x: number; y: number; w: number; h: number }

/** Smaller than this on screen is a click, not a region. */
const MIN_SIDE = 4;

/** The part between two presses, as shares (0 to 1) of a picture shown at `size`. */
export function cropRegion(start: CropPoint, end: CropPoint, size: { w: number; h: number }): CropRegion | null {
  const inside = (value: number, max: number) => Math.min(max, Math.max(0, value));
  const [left, right] = [inside(start.x, size.w), inside(end.x, size.w)].sort((a, b) => a - b) as [number, number];
  const [top, bottom] = [inside(start.y, size.h), inside(end.y, size.h)].sort((a, b) => a - b) as [number, number];
  if (right - left < MIN_SIDE || bottom - top < MIN_SIDE) return null;
  return { x: left / size.w, y: top / size.h, w: (right - left) / size.w, h: (bottom - top) / size.h };
}

/** The same part in the picture's own pixels, never empty. */
export function cropPixels(region: CropRegion, natural: { w: number; h: number }): CropRegion {
  const x = Math.min(natural.w - 1, Math.round(region.x * natural.w));
  const y = Math.min(natural.h - 1, Math.round(region.y * natural.h));
  return {
    x,
    y,
    w: Math.max(1, Math.min(natural.w - x, Math.round(region.w * natural.w))),
    h: Math.max(1, Math.min(natural.h - y, Math.round(region.h * natural.h))),
  };
}

/** `photos/cat.jpg?v=2` -> `cat-crop.png` */
export function cropFileName(src: string): string {
  const name = /^data:/i.test(src) ? '' : src.split(/[?#]/)[0]!.split('/').pop()!;
  let stem = name.replace(/\.[^.]*$/, '');
  try { stem = decodeURIComponent(stem); } catch { /* A name that only looks encoded. */ }
  return `${stem || 'picture'}-crop.png`;
}
