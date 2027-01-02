import { describe, expect, it } from 'vitest';
import { parseDesignBoardText } from '../../../shared/design-board';
import { importClaudeCanvas } from '../../../shared/design-boards/claude-canvas.ts';

const file = (path: string, body: string) => ({ path, body: Buffer.from(body) });
const canvas = {
  v: 3,
  pages: [{ id: 'one', name: 'Screens' }, { id: 'two', name: 'Flow' }],
  order: ['flow/Pay.dc.html', 'Main.dc.html'],
  boards: {
    'Main.dc.html': { x: 0, y: 0, w: 390, h: 844, title: 'Home' },
    'flow/Pay.dc.html': { x: 10, y: 20, w: 390, h: 844, page: 'two' },
    'Gone.dc.html': { x: 0, y: 0, w: 10, h: 10 },
  },
  notes: {
    title: { kind: 'title1', x: 0, y: -300, maxW: 200, text: 'A title too long for its row' },
    sticky: { x: 0, y: 900, w: 200, text: 'word '.repeat(80), fill: 'orange', size: 's', page: 'two' },
    area: { kind: 'section', x: -50, y: -50, w: 600, h: 1000, name: 'Start' },
    box: { kind: 'rect', x: 1, y: 2, w: 30, h: 40, color: 'teal' },
    doodle: { kind: 'pen', x: 1, y: 2, d: 'M 0 0' },
    curve: { kind: 'pen', x: 1, y: 2, w: 200, h: 100, color: 'red', d: 'M 0 50 C 50 0 100 0 150 50', d1: ' L 200 100' },
    up: { kind: 'arrow', x: 300, y: 100, x2: 100, y2: 40 },
    down: { kind: 'arrow', x: 5, y: 0, x2: 5, y2: 90 },
    flat: { kind: 'line', x: 10, y: 20 },
  },
};
const input = [
  file('project/canvas.json', JSON.stringify(canvas)),
  file('project/Main.dc.html', '<x-dc><img src="/_blob/abc123"><img src="/_blob/missing"></x-dc>'),
  file('project/flow/Pay.dc.html', '<x-dc><img src="/_blob/abc123"></x-dc>'),
  file('project/ds/kit/Button.dc.html', '<x-dc></x-dc>'),
  file('project/assets/abc123.png', 'png'),
  file('project/assets/look.css', 'a{background:url(/_blob/abc123)}'),
];

describe('Claude Design canvas import', () => {
  const result = importClaudeCanvas(input)!;
  const text = (path: string) => result.files.find((entry) => entry.path === path)?.body.toString('utf8');
  const { board, skipped } = parseDesignBoardText(text(result.boardFile)!);
  const item = (id: string) => board.items.find((entry) => entry.id === id)!;

  it('keeps pages, places and paint order of the artboards', () => {
    expect(skipped).toBe(0);
    expect(board.pages).toEqual(canvas.pages);
    expect(board.items.filter((entry) => entry.type === 'screen')).toMatchObject([
      { file: 'flow/Pay.dc.html', x: 10, y: 20, page: 'two' },
      { file: 'Main.dc.html', title: 'Home', page: 'one', groupId: 'area' },
    ]);
    expect(result.entryPage).toBe('Main.dc.html');
    // A design system's own pages are not screens and must not join by themselves.
    expect(board.hiddenFiles).toEqual(['ds/kit/Button.dc.html']);
  });

  it('keeps titles, notes, shapes and sections', () => {
    expect(item('title')).toMatchObject({ type: 'shape', shape: 'text', bold: true, w: 200 });
    expect((item('title') as { textSize: number }).textSize).toBeLessThan(20);
    expect(item('sticky')).toMatchObject({ type: 'note', color: 'orange', page: 'two' });
    expect(item('sticky').h).toBeGreaterThan(200);
    expect(item('box')).toMatchObject({ shape: 'rectangle', color: 'teal' });
    expect(item('curve')).toMatchObject({ shape: 'path', color: 'red', path: 'M 0 500 C 250 0 500 0 750 500 L 1000 1000' });
    expect(item('up')).toMatchObject({ shape: 'line', x: 100, y: 40, w: 200, h: 60, arrow: 'start' });
    expect(item('up')).not.toHaveProperty('rising');
    expect(item('down')).toMatchObject({ x: 5, y: 0, h: 90, arrow: 'end' });
    expect(item('flat')).toMatchObject({ x: 10, y: 20, w: 160 });
    expect(item('flat')).not.toHaveProperty('arrow');
    expect(board.groups).toEqual([{ id: 'area', title: 'Start' }]);
    expect(item('doodle')).toBeUndefined();
  });

  it('makes the pages work on their own', () => {
    expect(text('Main.dc.html')).toBe('<x-dc><img src="assets/abc123.png"><img src="/_blob/missing"></x-dc>');
    expect(text('flow/Pay.dc.html')).toContain('src="../assets/abc123.png"');
    expect(text('assets/look.css')).toBe('a{background:url(abc123.png)}');
    expect(text('support.js')).toContain('DCLogic');
    expect(text('flow/support.js')).toBe(text('support.js'));
    expect(importClaudeCanvas([...input, file('project/support.js', 'theirs')])!.files
      .find((entry) => entry.path === 'support.js')?.body.toString()).toBe('theirs');
  });

  it('leaves other exports alone', () => {
    expect(importClaudeCanvas([file('index.html', ''), file('canvas.json', '{"nodes":[]}')])).toBeNull();
  });
});
