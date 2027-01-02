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
    expect(item('box')).toMatchObject({ shape: 'rectangle', color: 'green' });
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
