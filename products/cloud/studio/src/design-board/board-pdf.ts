/** A word of a page and where it is, in page pixels. */
export interface PageWord { text: string; x: number; y: number; w: number; h: number }

export interface PdfPage {
  /** Page size in CSS pixels. */
  w: number;
  h: number;
  /** RGB bytes of the page's picture, row by row. */
  picture: { width: number; height: number; rgb: Uint8Array };
  words: readonly PageWord[];
}

/** CSS pixels are 1/96 inch, PDF units 1/72. */
const UNIT = 0.75;
const CODES_PER_FONT = 255;

const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff);
const hex = (value: number, digits: number) => value.toString(16).toUpperCase().padStart(digits, '0');
const number = (value: number) => String(Math.round(value * 1000) / 1000);

function utf16Hex(char: string): string {
  return Array.from({ length: char.length }, (_, index) => hex(char.charCodeAt(index), 4)).join('');
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Words are found one by one; readers need the spaces between them written out. */
function withSpaces(words: readonly PageWord[]): PageWord[] {
  return words.flatMap((word, index) => {
    const next = words[index + 1];
    const right = word.x + word.w;
    const sameLine = next && Math.abs(next.y - word.y) < word.h / 2 && next.x >= right - 1;
    return sameLine ? [word, { text: ' ', x: right, y: word.y, w: Math.max(1, next.x - right), h: word.h }] : [word];
  });
}

/**
 * A PDF with one picture per page and the page's words over it, unseen but
 * there to select, copy and search in any script.
 *
 * The words use Type 3 fonts whose glyphs are blank. Such a font needs no font
 * file, so nothing depends on which letters an embedded font happens to have;
 * the ToUnicode map says what each code reads as.
 */
export async function buildPicturePdf(pages: readonly PdfPage[]): Promise<Uint8Array> {
  const pageWords = pages.map((page) => withSpaces(page.words));
  const chars = [...new Set(pageWords.flat().flatMap((word) => Array.from(word.text)))];
  const place = new Map(chars.map((char, index) => [char, {
    font: Math.floor(index / CODES_PER_FONT),
    code: (index % CODES_PER_FONT) + 1,
  }]));
  const fontCount = Math.ceil(chars.length / CODES_PER_FONT);

  const objects: (Uint8Array | null)[] = [];
  const reserve = () => objects.push(null);
  const put = (id: number, body: string) => { objects[id - 1] = latin1(body); };
  const add = (body: string) => {
    const id = reserve();
    put(id, body);
    return id;
  };
  const addStream = async (dictionary: string, bytes: Uint8Array) => {
    const packed = await deflate(bytes);
    return objects.push(concat([
      latin1(`<< ${dictionary} /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`),
      packed,
      latin1('\nendstream'),
    ]));
  };

  const catalog = reserve();
  const tree = reserve();
  const blank = await addStream('', latin1('1000 0 d0'));
  const fonts: string[] = [];
  for (let font = 0; font < fontCount; font += 1) {
    const own = chars.slice(font * CODES_PER_FONT, (font + 1) * CODES_PER_FONT);
    // A bfchar block may hold at most 100 entries.
    const blocks = Array.from({ length: Math.ceil(own.length / 100) }, (_, block) => {
      const part = own.slice(block * 100, (block + 1) * 100);
      const lines = part.map((char, index) => `<${hex(block * 100 + index + 1, 2)}> <${utf16Hex(char)}>`);
      return `${part.length} beginbfchar\n${lines.join('\n')}\nendbfchar`;
    });
    const unicode = await addStream('', latin1([
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def /CMapType 2 def',
      '1 begincodespacerange <00> <FF> endcodespacerange',
      ...blocks,
      'endcmap CMapName currentdict /CMap defineresource pop end end',
    ].join('\n')));
    const names = own.map((_, index) => `/g${index + 1}`).join(' ');
    const id = add(`<< /Type /Font /Subtype /Type3 /FontBBox [0 -200 1000 800] /FontMatrix [0.001 0 0 0.001 0 0] `
      + `/CharProcs << ${own.map((_, index) => `/g${index + 1} ${blank} 0 R`).join(' ')} >> `
      + `/Encoding << /Type /Encoding /Differences [1 ${names}] >> /FirstChar 1 /LastChar ${own.length} `
      + `/Widths [${own.map(() => 1000).join(' ')}] /Resources << >> /ToUnicode ${unicode} 0 R >>`);
    fonts.push(`/F${font} ${id} 0 R`);
  }

  const kids: number[] = [];
  for (const [index, page] of pages.entries()) {
    const [w, h] = [page.w * UNIT, page.h * UNIT];
    const { width, height, rgb } = page.picture;
    const image = await addStream(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`, rgb,
    );
    const text = pageWords[index]!.map((word) => {
      const letters = Array.from(word.text).map((char) => place.get(char)!);
      const size = word.h * UNIT;
      // Every glyph is one em wide; squeeze them to the width the word has.
      const squeeze = ((word.w * UNIT) / (letters.length * size)) * 100;
      const runs: { font: number; codes: string }[] = [];
      for (const { font, code } of letters) {
        const last = runs.at(-1);
        if (last?.font === font) last.codes += hex(code, 2);
        else runs.push({ font, codes: hex(code, 2) });
      }
      const show = runs.map((run) => `/F${run.font} ${number(size)} Tf <${run.codes}> Tj`).join(' ');
      return `${number(squeeze)} Tz 1 0 0 1 ${number(word.x * UNIT)} ${number(h - (word.y + word.h * 0.8) * UNIT)} Tm ${show}`;
    });
    const content = await addStream('', latin1(
      `q ${number(w)} 0 0 ${number(h)} 0 0 cm /Im Do Q\nBT 3 Tr\n${text.join('\n')}\nET`,
    ));
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${number(w)} ${number(h)}] /Contents ${content} 0 R `
      + `/Resources << /XObject << /Im ${image} 0 R >> /Font << ${fonts.join(' ')} >> >> >>`));
  }
  put(catalog, `<< /Type /Catalog /Pages ${tree} 0 R >>`);
  put(tree, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] >>`);

  const parts = [latin1('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n')];
  let at = parts[0]!.length;
  const offsets = objects.map((body, index) => {
    const part = concat([latin1(`${index + 1} 0 obj\n`), body!, latin1('\nendobj\n')]);
    const start = at;
    parts.push(part);
    at += part.length;
    return start;
  });
  parts.push(latin1([
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f `,
    ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`,
  ].join('\n')));
  return concat(parts);
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}
