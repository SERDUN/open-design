import { describe, expect, it } from 'vitest';
import { isContentsPage, startDesignBoard } from '../../../shared/design-boards/start.ts';

const olderCanvas = JSON.stringify({
  artboards: [
    { file: 'A.dc.html', x: 0, y: 420, w: 2842, h: 1228, title: 'Colours', page: 'kit' },
    { file: 'B.dc.html', x: 10, y: 20, w: 390, h: 844, title: 'Lobby', page: 'plan' },
    { file: 'Gone.dc.html', x: 0, y: 0, w: 1, h: 1, page: 'kit' },
  ],
  annotations: [
    { id: 't', x: 0, y: 0, w: 240, maxW: 3000, text: 'Kit', kind: 'title1', size: 24, page: 'kit' },
    { id: 'about', x: 0, y: 200, w: 240, text: 'What the kit holds. '.repeat(8), size: 24, page: 'kit' },
    { id: 'sticky', x: 900, y: 20, w: 620, text: 'Proposal', fill: 'purple', page: 'plan' },
  ],
  pages: [{ id: 'kit', name: 'Kit' }, { id: 'plan', name: 'Plan' }],
});
const contents = '<title>Kit</title><h1>Kit</h1><ul><li><a href="a.html">Colours and type</a></li><li><a href="b/index.html">Buttons, all states</a></li><li><a href="c.html">Lists</a></li></ul>';
const project = (files: Record<string, string>) => [Object.keys(files), async (name: string) => files[name]!] as const;

describe('the board a project starts with', () => {
  it('is laid out as an older Claude Design canvas', async () => {
    const { board, canvas } = await startDesignBoard(...project({
      'canvas.json': olderCanvas, 'A.dc.html': '', 'B.dc.html': '', 'index.html': contents,
    }));
    expect(canvas).toBe('canvas.json');
    expect(board.pages.map((page) => page.name)).toEqual(['Kit', 'Plan']);
    expect(board.items.map(({ type, page }) => [type, page])).toEqual([
      ['screen', 'kit'], ['screen', 'plan'], ['shape', 'kit'], ['shape', 'kit'], ['note', 'plan'],
    ]);
    expect(board.items[0]).toMatchObject({ x: 0, y: 420, w: 2842, title: 'Colours' });
    expect(board.items[2]).toMatchObject({ shape: 'text', textSize: 72, bold: true });
    // Text that never got a width must not run down into the screens below it.
    expect(board.items[3]!.y + board.items[3]!.h).toBeLessThan(420);
    expect(board.hiddenFiles).toEqual(['index.html']);
  });

  it('finds the pages of a canvas in a folder, and refuses what is not a canvas', async () => {
    const files = { 'x.html': '', 'modes/canvas.json': olderCanvas, 'old/canvas.json': '{}', 'modes/A.dc.html': '' };
    expect((await startDesignBoard(...project(files), 'modes/canvas.json')).board.items[0]).toMatchObject({ file: 'modes/A.dc.html' });
    expect((await startDesignBoard(...project(files))).canvas).toBeNull();
    await expect(startDesignBoard(...project(files), 'old/canvas.json')).rejects.toThrow();
    await expect(startDesignBoard(...project(files), 'x.html')).rejects.toThrow();
  });

  it('leaves lists of links out, and keeps real pages that link too', async () => {
    const files = { 'index.html': contents, 'a.html': '', 'b/index.html': '<p>Buttons</p>', 'c.html': '' };
    const { board } = await startDesignBoard(...project(files));
    expect(board.hiddenFiles).toEqual(['index.html']);
    expect(board.items).toHaveLength(3);
    const landing = `${contents}<p>${'A real landing page says much more than where it leads. '.repeat(6)}</p>`;
    expect(isContentsPage('index.html', landing, new Set(['a.html', 'b/index.html', 'c.html']))).toBe(false);
    expect(isContentsPage('home.html', contents, new Set(['a.html', 'b/index.html', 'c.html']))).toBe(false);
  });
});
