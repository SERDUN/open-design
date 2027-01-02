// @ts-expect-error jsdom has no bundled types
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { DC_PAGE_RUNTIME } from '../../../shared/design-boards/dc-page-runtime.ts';

const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });

async function open(markup: string, script = '', siblings: Record<string, string> = {}, props = '{}') {
  const dom = new JSDOM(
    `<!doctype html><html><head><script>${DC_PAGE_RUNTIME}</script></head><body><x-dc>${markup}</x-dc>`
    + `<script type="text/x-dc" data-dc-script data-props='${props}'>${script}</script></body></html>`,
    {
      runScripts: 'dangerously',
      url: 'http://board.test/flow/Page.dc.html',
      beforeParse(window: { fetch: unknown }) {
        window.fetch = (async (url: URL) => {
          const body = siblings[new URL(url).pathname];
          return { ok: body !== undefined, status: body === undefined ? 404 : 200, text: async () => body };
        });
      },
    },
  );
  await settle();
  return dom.window.document;
}

describe('component page runtime', () => {
  it('fills holes, branches and loops', async () => {
    const page = await open(
      '<h1 style="color: {{ink}}">{{ title }}</h1><sc-if value="{{ no }}"><p>hidden</p></sc-if>'
      + '<sc-for list="{{ rows }}" as="row"><b class="r">{{ $index }}{{ row.name }}{{ mark }}</b></sc-for>',
      `class Component extends DCLogic { renderVals() {
        return { title: this.props.title ?? '<Hi>', ink: 'red', no: false, mark: '!', rows: [{ name: 'a' }, { name: 'b' }] };
      } }`,
    );
    expect(page.querySelector('h1')!.textContent).toBe('<Hi>');
    expect(page.querySelector('h1')!.getAttribute('style')).toBe('color: red');
    expect([...page.querySelectorAll('.r')].map((el: any) => el.textContent)).toEqual(['0a!', '1b!']);
    expect(page.body.textContent).not.toContain('hidden');
  });

  it('answers events with new state and keeps the elements it can', async () => {
    const page = await open(
      '<input value="kept"><button onClick="{{ more }}">{{ count }}</button>',
      `class Component extends DCLogic {
        constructor(props) { super(props); this.state = { count: 1 }; }
        renderVals() { return { count: this.state.count, more: () => this.setState((s) => ({ count: s.count + 1 })) }; }
      }`,
    );
    const button = page.querySelector('button')!;
    button.click();
    await settle();
    button.click();
    await settle();
    expect(page.querySelector('button')).toBe(button);
    expect(button.textContent).toBe('3');
  });

  it('mounts sibling components with their props, styles and own state', async () => {
    const card = '<x-dc><helmet><style>.card{}</style></helmet><i class="card" onClick="{{ hit }}">{{ label }}{{ hits }}</i></x-dc>'
      + `<script data-dc-script>class Component extends DCLogic {
        constructor(props) { super(props); this.state = { hits: 0 }; }
        renderVals() { return { label: this.props.bigLabel, hits: this.state.hits, hit: () => this.setState({ hits: 1 }) }; }
      }</script>`;
    const page = await open(
      '<dc-import name="Card" big-label="A" hint-size="10px,20px"></dc-import><dc-import name="Card" big-label="{{ b }}"></dc-import>',
      'class Component extends DCLogic { renderVals() { return { b: "B" }; } }',
      { '/flow/Card.dc.html': card },
    );
    const cards = () => [...page.querySelectorAll('.card')];
    expect(cards().map((el: any) => el.textContent)).toEqual(['A0', 'B0']);
    expect(page.head.querySelectorAll('style')).toHaveLength(1);
    cards()[1]!.click();
    await settle();
    expect(cards().map((el: any) => el.textContent)).toEqual(['A0', 'B1']);
  });

  it('starts a page from its tweak defaults and picks bound options', async () => {
    const page = await open(
      '<p>{{ mood }}</p><select value="{{ size }}"><option>s</option><option>m</option></select>',
      'class Component extends DCLogic { renderVals() { return { mood: this.props.mood, size: "m" }; } }',
      {},
      '{"mood":{"editor":"text","default":"calm"},"$preview":{"width":1}}',
    );
    expect(page.querySelector('p')!.textContent).toBe('calm');
    expect(page.querySelector('select')!.value).toBe('m');
  });

  it('tells a component when it comes, changes and goes', async () => {
    const part = `<x-dc><u>part</u></x-dc><script data-dc-script>class Component extends DCLogic {
      componentDidMount() { document.title += 'M'; } componentDidUpdate() { document.title += 'U'; } componentWillUnmount() { document.title += 'X'; }
    }</script>`;
    const page = await open(
      '<sc-if value="{{ on }}"><dc-import name="Part"></dc-import></sc-if><button onClick="{{ step }}">go</button>',
      `class Component extends DCLogic { constructor(p) { super(p); this.state = { n: 0 }; }
        renderVals() { return { on: this.state.n < 2, step: () => this.setState({ n: this.state.n + 1 }) }; } }`,
      { '/flow/Part.dc.html': part },
    );
    expect(page.title).toBe('M');
    page.querySelector('button')!.click();
    await settle();
    page.querySelector('button')!.click();
    await settle();
    expect(page.title).toBe('MUX');
    expect(page.querySelector('u')).toBeNull();
  });

  it('shows the rest of the page when a component is missing or broken', async () => {
    const page = await open('<p>Still here</p><dc-import name="Gone" hint-size="10px,20px"></dc-import>', 'class Component extends {');
    expect(page.querySelector('p')!.textContent).toBe('Still here');
  });
});
