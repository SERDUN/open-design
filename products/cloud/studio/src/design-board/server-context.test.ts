import { expect, test } from 'vitest';
import { boardConnections } from '../../../shared/design-boards/context.ts';
import { addDesignBoardFileCard, addDesignBoardScreen, designBoardFileCardId, designBoardScreenId, emptyDesignBoard, serializeDesignBoard } from '../../../shared/design-board.ts';

test('arrows from a brief and a note tell what a page is based on', async () => {
  let board = addDesignBoardScreen(emptyDesignBoard(), 'index.html');
  board = addDesignBoardFileCard(board, 'brief.md');
  board = {
    ...board,
    items: [...board.items, { id: 'note', type: 'note', x: 0, y: 2000, w: 200, h: 200, text: 'Keep it calm', color: 'yellow' }],
    connectors: [
      { id: 'a', from: designBoardFileCardId('brief.md'), to: designBoardScreenId('index.html') },
      { id: 'b', from: 'note', to: designBoardScreenId('index.html') },
    ],
  };
  const read = async () => serializeDesignBoard(board);
  const connections = await boardConnections(['index.html', 'brief.md', 'main.board.json'], read);
  expect(connections.find(({ file }) => file === 'index.html')).toEqual({
    board: 'main.board.json', file: 'index.html', basedOn: ['brief.md'], notes: ['Keep it calm'],
  });
  expect((await boardConnections(['index.html', 'main.board.json'], read)).find(({ file }) => file === 'index.html')?.basedOn).toEqual([]);
  expect(await boardConnections(['index.html', 'main.board.json'], async () => 'not a board')).toEqual([]);
});
