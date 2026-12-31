import { describe, expect, it } from 'vitest';
import { addNewDesignBoardScreens, emptyDesignBoard, type DesignBoardScreen } from '@open-design/contracts';
import { boardSelection, readingOrder } from '../../../src/components/design-board/board-export';

const board = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'b.html', 'c.html']);
const [a, b, c] = board.items as [DesignBoardScreen, DesignBoardScreen, DesignBoardScreen];

describe('board export', () => {
  it('orders pages by rows, forgiving uneven tops', () => {
    const at = (screen: DesignBoardScreen, x: number, y: number) => ({ ...screen, x, y, w: 400, h: 800 });
    const order = readingOrder([at(a, 0, 1000), at(b, 500, 0), at(c, 0, 60)]);
    expect(order.map((screen) => screen.file)).toEqual(['c.html', 'b.html', 'a.html']);
  });

  it('keeps only arrows between chosen items', () => {
    const linked = {
      ...board,
      connectors: [{ id: '1', from: a.id, to: b.id }, { id: '2', from: b.id, to: c.id }],
    };
    const chosen = boardSelection(linked, new Set([a.id, b.id]));
    expect(chosen.items).toHaveLength(2);
    expect(chosen.connectors.map((connector) => connector.id)).toEqual(['1']);
  });
});
