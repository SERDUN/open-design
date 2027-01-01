import { describe, expect, it } from 'vitest';
import { cropFileName, cropPixels, cropRegion } from '../../src/components/image-crop';
import { projectImageUrl } from '../../src/providers/registry';

describe('cropping a picture', () => {
  const size = { w: 200, h: 100 };

  it('takes the part between two presses, in any direction and never past the edge', () => {
    const part = { x: 0.25, y: 0.5, w: 0.5, h: 0.5 };
    expect(cropRegion({ x: 50, y: 50 }, { x: 150, y: 100 }, size)).toEqual(part);
    expect(cropRegion({ x: 150, y: 400 }, { x: 50, y: 50 }, size)).toEqual(part);
    expect(cropRegion({ x: 50, y: 50 }, { x: 52, y: 90 }, size)).toBeNull();
  });

  it('cuts in the pixels of the picture itself', () => {
    expect(cropPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.5 }, { w: 1000, h: 301 })).toEqual({ x: 250, y: 151, w: 500, h: 150 });
    expect(cropPixels({ x: 0.99, y: 0.99, w: 0.01, h: 0.01 }, { w: 3, h: 3 })).toEqual({ x: 2, y: 2, w: 1, h: 1 });
  });

  it('names the cut after the picture', () => {
    expect(cropFileName('../img/my%20cat.jpg?v=1')).toBe('my cat-crop.png');
    expect(cropFileName('data:image/png;base64,AA/BB')).toBe('picture-crop.png');
  });

  it('finds the picture a page names', () => {
    expect(projectImageUrl('p', 'pages/a b/home.html', '../img/my%20cat.jpg')).toContain('/pages/img/my%20cat.jpg');
    expect(projectImageUrl('p', 'home.html', 'https://x.test/a.png')).toBe('https://x.test/a.png');
  });
});
