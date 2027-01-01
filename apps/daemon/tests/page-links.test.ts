import { describe, expect, it } from 'vitest';
import { brokenPageLinks, pageLinksHint } from '../src/design/page-links.js';

const check = (files: Record<string, string>) => brokenPageLinks(Object.keys(files), async (name) => files[name]!);

describe('links between pages', () => {
  it('finds the ones that lead nowhere, from markup and from scripts', async () => {
    expect(await check({
      'index.html': '<a href="pages/list.html">ok</a><a class="x" href=\'pages/gone.html?a=1\'>no</a><button onclick="location.href=\'buy.html\'">no</button>',
      'pages/list.html': '<a href="../index.html">ok</a><a href="my%20item.html">ok</a><script>window.location = "away.html"; location.assign(`../index.html`)</script>',
      'pages/my item.html': '<a href="..">ok</a>',
    })).toEqual([
      { file: 'index.html', href: 'pages/gone.html?a=1', problem: 'missing-page' },
      { file: 'index.html', href: 'buy.html', problem: 'missing-page' },
      { file: 'pages/list.html', href: 'away.html', problem: 'missing-page' },
    ]);
  });

  it('finds a place that is not on the page, unless a script may add it', async () => {
    expect(await check({
      'a.html': '<h1 id="top-part">A</h1><a href="#top-part">ok</a><a href="#nope">no</a><a href="b.html#late">ok</a><a href="c.html#x">no</a>',
      'b.html': '<script>render()</script>',
      'c.html': '<p>C</p>',
    })).toEqual([
      { file: 'a.html', href: '#nope', problem: 'missing-place' },
      { file: 'a.html', href: 'c.html#x', problem: 'missing-place' },
    ]);
  });

  it('leaves alone what it cannot know', async () => {
    expect(await check({
      'a.html': '<a href="https://x.test/p.html">s</a><a href="mailto:a@b.c">m</a><a href="/api">r</a><a href="{{ url }}">t</a><a href="#/route">h</a><a href="#">x</a><!-- <a href="old.html"> -->',
      '.file-versions/x/1.html': '<a href="gone.html">old</a>',
    })).toEqual([]);
  });

  it('tells the agent only when there is more than one page', () => {
    expect(pageLinksHint(1, [])).toBe('');
    expect(pageLinksHint(2, [])).not.toContain('Broken before');
    expect(pageLinksHint(2, [{ file: 'a.html', href: 'b.html', problem: 'missing-page' }])).toContain('- `a.html` links to "b.html": no such page');
  });
});
