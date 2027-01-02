import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { designHttp, designProjectsFor, dispatchDesignTool } from '../design-projects.ts';
import { designRoutes } from '../shared/design-project.ts';
import { designBoardFileCardId, designBoardScreenId, type DesignBoardDocument } from '../shared/design-board.ts';

async function studio() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-board-test-'));
  const json = async (req: http.IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL((req.url ?? '/').replace('/motion-api/', '/api/'), 'http://localhost');
    if (!await designHttp(req, res, url, dir, '', json)) res.writeHead(404).end();
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const service = designProjectsFor(dir);
  const project = await service.create({ requestId: 'req-board-create', scenario: 'prototype', title: 'Board' });
  const call = async (route: string, init?: RequestInit) => {
    const response = await fetch(base + route, init);
    return { status: response.status, body: await response.json() as any };
  };
  const save = (board: DesignBoardDocument, expectedRevision: string | null) => call(designRoutes.board(project.id), {
    method: 'PUT', body: JSON.stringify({ path: 'main.board.json', board, expectedRevision }),
  });
  return {
    dir, base, service, project, call, save,
    read: () => call(`${designRoutes.board(project.id)}?path=main.board.json`),
    start: async () => (await call(designRoutes.boardStart(project.id))).body.board as DesignBoardDocument,
    close: async () => {
      await new Promise(resolve => { server.close(resolve); });
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('a board starts with the pages of the project and is layout, not content', async () => {
  const { service, project, start, save, read, close } = await studio();
  try {
    const board = await start();
    assert.deepEqual(board.items.map(item => 'file' in item && item.file), ['index.html']);
    assert.equal((await read()).status, 404);
    const saved = await save(board, null);
    assert.equal(saved.status, 200);
    assert.equal((await read()).body.revision, saved.body.revision);

    const after = await service.get(project.id);
    assert.equal(after.revision, project.revision);
    assert.equal(after.versionLabel, 'v1');
    assert.ok(after.files.some(file => file.path === 'main.board.json'));
  } finally { await close(); }
});

test('a save made from an older board is refused', async () => {
  const { start, save, close } = await studio();
  try {
    const board = await start();
    const first = await save(board, null);
    const moved = { ...board, items: board.items.map(item => ({ ...item, x: item.x + 10 })) };
    assert.equal((await save(moved, null)).status, 409);
    const second = await save(moved, first.body.revision);
    assert.equal(second.status, 200);
    assert.equal((await save(board, first.body.revision)).status, 409);
  } finally { await close(); }
});

test('bad paths and malformed boards are refused', async () => {
  const { project, call, save, start, service, close } = await studio();
  try {
    const board = await start();
    for (const wrong of ['index.html', '../main.board.json']) {
      const response = await call(designRoutes.board(project.id), { method: 'PUT', body: JSON.stringify({ path: wrong, board, expectedRevision: null }) });
      assert.equal(response.status, 400, wrong);
    }
    assert.equal((await save({ ...board, items: [...board.items, board.items[0]!] }, null)).status, 400);
    await assert.rejects(
      service.write(project.id, { requestId: 'req-bad-board', expectedRevision: project.revision, files: [{ path: 'main.board.json', content: '{}' }] }),
      /main\.board\.json/,
    );
  } finally { await close(); }
});

test('going back to an earlier version keeps the board', async () => {
  const { service, project, start, save, read, close } = await studio();
  try {
    await save(await start(), null);
    const edited = await service.write(project.id, {
      requestId: 'req-board-edit', expectedRevision: project.revision, files: [{ path: 'index.html', content: '<h1>Two</h1>' }],
    });
    const stored = (await read()).body.revision;
    await service.restoreVersion(project.id, project.versionId!, { requestId: 'req-board-restore', expectedRevision: edited.project.revision });
    assert.equal((await read()).body.revision, stored);
    assert.equal((await service.get(project.id)).revision, project.revision);
  } finally { await close(); }
});

test('a preview for the board can answer it, an ordinary one is left alone', async () => {
  const { base, project, close } = await studio();
  try {
    const address = base + designRoutes.raw(project.id, 'index.html');
    assert.doesNotMatch(await (await fetch(address)).text(), /data-od-board-page/);
    assert.match(await (await fetch(`${address}?board=1`)).text(), /data-od-board-page/);
  } finally { await close(); }
});

test('an agent reads what arrows connect', async () => {
  const { dir, service, project, start, save, close } = await studio();
  try {
    await service.write(project.id, {
      requestId: 'req-agent-brief', expectedRevision: project.revision, files: [{ path: 'brief.md', content: '# Calm' }],
    });
    const board = await start();
    await save({
      ...board,
      items: [...board.items, { id: designBoardFileCardId('brief.md'), type: 'file', file: 'brief.md', x: 0, y: 2000, w: 560, h: 720 }],
      connectors: [{ id: 'a', from: designBoardFileCardId('brief.md'), to: designBoardScreenId('index.html') }],
    }, null);
    const got = await dispatchDesignTool('motion_design_project', { action: 'get', projectId: project.id }, dir, '') as any;
    assert.deepEqual(got.boardConnections.find((entry: any) => entry.file === 'index.html').basedOn, ['brief.md']);
  } finally { await close(); }
});

test('an agent changes part of a file, all edits or none', async () => {
  const { dir, service, project, close } = await studio();
  try {
    const written = await service.write(project.id, {
      requestId: 'req-agent-files', expectedRevision: project.revision,
      files: [{ path: 'brief.md', content: '# Calm' }, { path: 'index.html', content: '<h1>One</h1><p>One more</p>' }],
    });
    const replace = (edits: unknown, expectedRevision = written.project.revision) => dispatchDesignTool(
      'motion_design_edit', { action: 'replace', projectId: project.id, expectedRevision, edits }, dir, '',
    );
    await assert.rejects(replace([{ path: 'index.html', oldText: 'One', newText: 'Two' }]), /more than once/);
    await assert.rejects(replace([{ path: 'brief.md', oldText: 'Calm', newText: 'Loud' }, { path: 'index.html', oldText: 'Nope', newText: 'Two' }]), /was not found/);
    await assert.rejects(replace([{ path: 'index.html', oldText: '<h1>One', newText: 'x' }], project.revision), /revision/);
    assert.equal((await service.get(project.id)).revision, written.project.revision);
    await replace([{ path: 'index.html', oldText: '<h1>One', newText: '<h1>Two' }, { path: 'brief.md', oldText: 'Calm', newText: 'Loud' }]);
    assert.match((await service.readFile(project.id, 'index.html')).content, /<h1>Two<\/h1><p>One more/);
    assert.match((await service.readFile(project.id, 'brief.md')).content, /Loud/);
  } finally { await close(); }
});

test('a check names links between pages that lead nowhere', async () => {
  const { service, project, close } = await studio();
  try {
    await service.write(project.id, {
      requestId: 'req-links', expectedRevision: project.revision, files: [{ path: 'index.html', content: '<h1>One</h1><a href="gone.html">x</a>' }],
    });
    const checked = await service.check(project.id);
    assert.equal(checked.passed, true);
    assert.ok(checked.warnings?.some(warning => /index\.html links to "gone\.html": no such page/.test(warning)));
  } finally { await close(); }
});

test('a Claude Design canvas is imported as a board', async () => {
  const { dir, service, close } = await studio();
  try {
    const source = path.join(dir, 'canvas');
    await mkdir(source);
    await writeFile(path.join(source, 'canvas.json'), JSON.stringify({
      v: 3, pages: [{ id: 'plan', name: 'Plan' }], order: ['Lobby.dc.html'],
      boards: { 'Lobby.dc.html': { x: 10, y: 20, w: 390, h: 844, title: 'Lobby' } },
      notes: {},
    }));
    await writeFile(path.join(source, 'Lobby.dc.html'), '<html><body><x-dc><h1>Lobby</h1></x-dc></body></html>');
    const [imported] = await service.importPath(source);
    assert.ok(imported!.files.some(file => file.path.endsWith('.board.json')));
  } finally { await close(); }
});
