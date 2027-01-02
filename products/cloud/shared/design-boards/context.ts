import { designBoardItemFile, isDesignBoardFileName, parseDesignBoardText, relatedOnDesignBoard, type DesignBoardDocument } from '../design-board.ts';

const MAX_TEXT = 2_000;

/** What people connected with arrows to one file of a project. */
export interface BoardConnection {
  board: string;
  file: string;
  /** Files it is based on. They exist in the project. */
  basedOn: string[];
  notes: string[];
}

/**
 * Arrows between files and notes say what a page is based on. An Agent cannot
 * see the board, so it gets them as a list.
 */
export async function boardConnections(
  names: readonly string[],
  readText: (name: string) => Promise<string>,
): Promise<BoardConnection[]> {
  const files = new Set(names);
  const connections: BoardConnection[] = [];
  for (const board of names.filter(isDesignBoardFileName)) {
    let document: DesignBoardDocument;
    try {
      ({ board: document } = parseDesignBoardText(await readText(board)));
    } catch {
      // A board that cannot be read connects nothing.
      continue;
    }
    for (const file of new Set(document.items.flatMap(item => designBoardItemFile(item) ?? []))) {
      if (!files.has(file)) continue;
      const related = relatedOnDesignBoard(document, file);
      const basedOn = related.files.filter(name => files.has(name));
      const notes = related.texts.map(text => text.slice(0, MAX_TEXT));
      if (basedOn.length > 0 || notes.length > 0) connections.push({ board, file, basedOn, notes });
    }
  }
  return connections;
}
