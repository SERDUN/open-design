import type http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addDesignBoardFileCard,
  addNewDesignBoardScreens,
  emptyDesignBoard,
  type DesignBoardDocument,
  type DesignBoardResponse,
} from '@open-design/contracts';

import { runBoardCommand } from '../src/board-cli.js';
import { startServer } from '../src/server.js';

const PATH = 'main.board.json';

describe('project boards', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as { url: string; server: http.Server };
    baseUrl = started.url;
    server = started.server;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  async function post(url: string, body: unknown, method = 'POST') {
    return fetch(`${baseUrl}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function createProject(files: string[] = ['a.html', 'screens/b.html']) {
    const id = `board-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    expect((await post('/api/projects', { id, name: id })).status).toBe(200);
    for (const name of files) {
      expect((await post(`/api/projects/${id}/files`, { name, content: '<h1>x</h1>' })).status).toBe(200);
    }
    return id;
  }

  const save = (id: string, board: DesignBoardDocument, expectedRevision: string | null) => (
    post(`/api/projects/${id}/board`, { path: PATH, board, expectedRevision }, 'PUT')
  );
  const read = async (id: string): Promise<DesignBoardResponse> => {
    const response = await fetch(`${baseUrl}/api/projects/${id}/board?path=${PATH}`);
    expect(response.status).toBe(200);
    return await response.json() as DesignBoardResponse;
  };
  const cli = (positionals: string[], flags: Record<string, string | boolean> = {}) => (
    runBoardCommand({ positionals, flags, baseUrl, headers: {} })
  );

  it('creates, reads and lists a board as its own file kind', async () => {
    const id = await createProject();
    const board = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html']);
    const created = await save(id, board, null);
    expect(created.status).toBe(200);
    const body = await created.json() as { revision: string; file: { kind: string } };
    expect(body.file.kind).toBe('board');
    expect(await read(id)).toEqual({ path: PATH, board, revision: body.revision, skipped: 0 });
    const list = await (await fetch(`${baseUrl}/api/projects/${id}/boards`)).json();
    expect(list).toMatchObject({ boards: [{ path: PATH, screenCount: 1 }] });
  });

  it('refuses a save based on an old revision, including two at once', async () => {
    const id = await createProject();
    expect((await save(id, emptyDesignBoard(), null)).status).toBe(200);
    expect((await save(id, emptyDesignBoard(), null)).status).toBe(409);
    const { revision } = await read(id);
    const results = await Promise.all(['a.html', 'screens/b.html'].map((file) => (
      save(id, addNewDesignBoardScreens(emptyDesignBoard(), [file]), revision)
    )));
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
  });

  it('sees an edit made directly on disk as a new revision', async () => {
    const id = await createProject();
    await save(id, emptyDesignBoard(), null);
    const { revision } = await read(id);
    await post(`/api/projects/${id}/files`, { name: PATH, content: JSON.stringify({ ...emptyDesignBoard(), autoAdd: false }) });
    expect((await save(id, emptyDesignBoard(), revision)).status).toBe(409);
    expect((await read(id)).board.autoAdd).toBe(false);
  });

  it('rejects other paths and never overwrites a foreign file', async () => {
    const id = await createProject();
    for (const bad of ['a.html', '../x.board.json', '/x.board.json', '']) {
      const response = await post(`/api/projects/${id}/board`, { path: bad, board: emptyDesignBoard(), expectedRevision: null }, 'PUT');
      expect(response.status).toBe(400);
    }
    expect((await save(id, { nope: true } as never, null)).status).toBe(422);
    await post(`/api/projects/${id}/files`, { name: PATH, content: '{"mine":1}' });
    expect((await fetch(`${baseUrl}/api/projects/${id}/board?path=${PATH}`)).status).toBe(422);
    expect((await fetch(`${baseUrl}/api/projects/missing/board?path=${PATH}`)).status).toBe(404);
  });

  it('follows a page rename', async () => {
    const id = await createProject();
    const board = addNewDesignBoardScreens(emptyDesignBoard(), ['a.html', 'screens/b.html']);
    await save(id, board, null);
    expect((await post(`/api/projects/${id}/files/rename`, { from: 'a.html', to: 'start.html' })).status).toBe(200);
    const { board: after } = await read(id);
    expect(after.items[0]).toMatchObject({ ...board.items[0], file: 'start.html' });
    expect(after.items).toHaveLength(2);
  });

  it('links boards and lays one out anew without losing the old one', async () => {
    const id = await createProject();
    await post(`/api/projects/${id}/files`, { name: 'a.html', content: '<p>a</p>' });
    await post(`/api/projects/${id}/files`, { name: 'canvas.json', content: JSON.stringify({ artboards: [{ file: 'a.html', x: 7, y: 9, w: 300, h: 200 }], annotations: [] }) });
    const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cli = (positionals: string[], flags = {}) => runBoardCommand({ positionals, flags, baseUrl, headers: {} });
      expect(await cli(['create', id, 'main'], { empty: true })).toBe(0);
      expect(await cli(['create', id, 'main'])).not.toBe(0);
      expect(await cli(['create', id, 'main'], { replace: true })).toBe(0);
      expect((await read(id)).board.items).toMatchObject([{ file: 'a.html', x: 7, y: 9, w: 300 }]);
      expect(await cli(['link', id, 'main'], { 'to-board': 'main-before', title: 'Before' })).toBe(0);
      expect(await cli(['link', id, 'main'], { 'to-board': 'x', 'to-project': 'y' })).toBe(2);
      expect((await post(`/api/projects/${id}/files/rename`, { from: 'main-before.board.json', to: 'old.board.json' })).status).toBe(200);
      expect((await read(id)).board.items.at(-1)).toMatchObject({ type: 'link', board: 'old.board.json', title: 'Before' });
    } finally {
      write.mockRestore();
      warn.mockRestore();
    }
  });

  it('follows a document rename', async () => {
    const id = await createProject();
    await post(`/api/projects/${id}/files`, { name: 'spec.md', content: '# Spec' });
    await save(id, addDesignBoardFileCard(emptyDesignBoard(), 'spec.md'), null);
    expect((await post(`/api/projects/${id}/files/rename`, { from: 'spec.md', to: 'docs/brief.md' })).status).toBe(200);
    expect((await read(id)).board.items).toMatchObject([{ type: 'file', file: 'docs/brief.md' }]);
  });

  it('works end to end through the CLI', async () => {
    const id = await createProject();
    const dir = await mkdtemp(path.join(tmpdir(), 'od-board-'));
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await cli(['create', id, 'main'])).toBe(0);
      expect((await read(id)).board.items).toHaveLength(2);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'note.txt'), 'Check the empty state\n');
      // Parallel writers must both land.
      expect(await Promise.all([
        cli(['note', id, 'main'], { 'prompt-file': path.join(dir, 'note.txt') }),
        cli(['connect', id, 'main', 'a.html', 'screens/b.html'], { label: 'Next' }),
        cli(['add', id, 'main', 'a.html'], { x: '-40', frame: 'phone' }),
      ])).toEqual([0, 0, 0]);
      const { board } = await read(id);
      expect(board.items.find((item) => item.type === 'note')).toMatchObject({ text: 'Check the empty state' });
      expect(board.items.find((item) => item.type === 'screen' && item.file === 'a.html')).toMatchObject({ x: -40, frame: 'phone' });
      expect(board.connectors).toMatchObject([{ label: 'Next' }]);
      expect(await cli(['shape', id, 'main', 'text'], { prompt: 'Checkout', x: '7' })).toBe(0);
      expect(await cli(['shape', id, 'main', 'star'])).toBe(2);
      expect((await read(id)).board.items.at(-1)).toMatchObject({ type: 'shape', shape: 'text', text: 'Checkout', x: 7 });
      expect(await cli(['page', id, 'main', 'add', 'Flows'])).toBe(0);
      expect(await cli(['move', id, 'main', 'screens/b.html'], { page: 'Flows' })).toBe(0);
      expect(await cli(['page', id, 'main', 'rename', 'Flows', 'Checkout'])).toBe(0);
      expect(await cli(['move', id, 'main', 'a.html'], { page: 'Flows' })).toBe(2);
      const paged = (await read(id)).board;
      expect(paged.pages.map((page) => page.name)).toEqual(['Page 1', 'Checkout']);
      expect(paged.items.find((item) => item.type === 'screen' && item.file === 'screens/b.html')?.page).toBe(paged.pages[1]!.id);
      expect(await cli(['page', id, 'main', 'remove', 'Checkout'])).toBe(0);
      expect(await cli(['page', id, 'main', 'remove', 'Page 1'])).toBe(2);
      expect(await cli(['add', id, 'main', 'spec.md'], { x: '-900' })).toBe(0);
      expect(await cli(['add', id, 'main', 'spec.md'], { frame: 'phone' })).toBe(2);
      expect(await cli(['connect', id, 'main', 'spec.md', 'a.html'])).toBe(0);
      expect((await read(id)).board.items.at(-1)).toMatchObject({ type: 'file', file: 'spec.md', x: -900 });
      out.mockClear();
      expect(await cli(['related', id, 'main', 'a.html'])).toBe(0);
      expect(out).toHaveBeenCalledWith('spec.md\n');
      expect(await cli(['remove', id, 'main', 'a.html'])).toBe(0);
      expect((await read(id)).board).toMatchObject({ hiddenFiles: ['a.html', 'screens/b.html'], connectors: [] });
      expect(await cli(['remove', id, 'main', 'a.html'])).toBe(2);
      expect(await cli(['create', id, 'main'])).toBe(1);
    } finally {
      out.mockRestore();
      err.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
