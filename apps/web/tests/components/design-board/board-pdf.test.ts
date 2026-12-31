import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildPicturePdf } from '../../../src/components/design-board/board-pdf';

function streams(pdf: Buffer): string[] {
  const found: string[] = [];
  for (let at = pdf.indexOf('/Length '); at >= 0; at = pdf.indexOf('/Length ', at + 1)) {
    const length = Number.parseInt(pdf.toString('latin1', at + 8, at + 20), 10);
    const start = pdf.indexOf('stream\n', at) + 7;
    found.push(inflateSync(pdf.subarray(start, start + length)).toString('latin1'));
  }
  return found;
}

describe('picture PDF', () => {
  it('keeps the words of a page readable in any script', async () => {
    const pdf = Buffer.from(await buildPicturePdf([{
      w: 100, h: 50, picture: { width: 1, height: 1, rgb: new Uint8Array([1, 2, 3]) },
      words: [
        { text: 'Їжак', x: 10, y: 10, w: 40, h: 20 },
        { text: '👍', x: 60, y: 10, w: 20, h: 20 },
        { text: 'ї', x: 10, y: 32, w: 9, h: 20 },
      ],
    }]));
    const parts = streams(pdf);
    const map = parts.find((part) => part.includes('beginbfchar'))!;
    expect(map).toContain('<01> <0407>');
    expect(map).toContain('<06> <D83DDC4D>');
    // A space between words of one line, none before the next line.
    expect(map).toContain('<05> <0020>');
    expect(parts.find((part) => part.includes('Tj'))!.match(/<05> Tj/g)).toHaveLength(1);
    expect(parts.find((part) => part.includes('Tj'))).toContain('<01020304> Tj');
    // Every offset in the table points at the object it names.
    const text = pdf.toString('latin1');
    const table = text.slice(Number(/startxref\n(\d+)/.exec(text)![1]));
    [...table.matchAll(/(\d{10}) 00000 n/g)].forEach((entry, index) => {
      expect(text.slice(Number(entry[1])).startsWith(`${index + 1} 0 obj`)).toBe(true);
    });
  });

  it('spreads more letters than one font can hold', async () => {
    const letters = Array.from({ length: 300 }, (_, index) => String.fromCharCode(0x4e00 + index)).join('');
    const pdf = Buffer.from(await buildPicturePdf([{
      w: 10, h: 10, picture: { width: 1, height: 1, rgb: new Uint8Array(3) }, words: [{ text: letters, x: 0, y: 0, w: 10, h: 2 }],
    }]));
    expect(pdf.toString('latin1').match(/\/Type3/g)).toHaveLength(2);
  });
});
