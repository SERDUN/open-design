import { describe, expect, it } from 'vitest';
import {
  addDesignBoardFileCard,
  addNewDesignBoardScreens,
  emptyDesignBoard,
  serializeDesignBoard,
  type DesignBoardDocument,
} from '@open-design/contracts';
import { boardContextHint } from '../src/design/board-context.js';

const board = ((): DesignBoardDocument => {
  const files = ['spec.md', 'flow.sketch.json', 'gone.md'].reduce(
    (next, file) => addDesignBoardFileCard(next, file),
    addNewDesignBoardScreens(emptyDesignBoard(), ['pay.html', 'list.html']),
  );
  const id = (file: string) => files.items.find((item) => 'file' in item && item.file === file)!.id;
  const arrow = (from: string, to: string) => ({ id: `${from}-${to}`, from, to });
  return {
    ...files,
    items: [...files.items, { type: 'note', id: 'n', x: 0, y: 0, w: 200, h: 100, color: 'yellow', text: 'Show "fee" first' }],
    connectors: [
      arrow(id('spec.md'), id('flow.sketch.json')),
      arrow(id('flow.sketch.json'), id('pay.html')),
      arrow(id('gone.md'), id('pay.html')),
      arrow('n', id('pay.html')),
      arrow(id('pay.html'), id('list.html')),
    ],
  };
})();
const files = (...names: [string, number][]) => names.map(([name, mtime]) => ({ name, mtime }));
const project = files(['main.board.json', 1], ['bad.board.json', 1], ['pay.html', 1], ['list.html', 1], ['spec.md', 1], ['flow.sketch.json', 5]);
const read = async (name: string) => (name === 'main.board.json' ? serializeDesignBoard(board) : 'not a board');

describe('board context for the agent', () => {
  it('names the files and notes that arrows lead to, and not the next page', async () => {
    const hint = await boardContextHint(['pay.html'], project, read);
    expect(hint).toContain('`flow.sketch.json`');
    expect(hint).toContain('`spec.md`');
    expect(hint).toContain('note: "Show \\"fee\\" first"');
    expect(hint).not.toContain('list.html');
    expect(hint).not.toContain('gone.md');
  });

  it('points to the picture of a sketch only while it is current', async () => {
    expect(await boardContextHint(['pay.html'], [...project, ...files(['flow.png', 4])], read)).not.toContain('flow.png');
    expect(await boardContextHint(['pay.html'], [...project, ...files(['flow.png', 6])], read)).toContain('flow.png');
  });

  it('says nothing about files without connections', async () => {
    expect(await boardContextHint(['list.html'], project, read)).toBe('');
    expect(await boardContextHint([], project, read)).toBe('');
  });
});
