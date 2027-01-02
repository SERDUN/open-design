/** A file name that is safe in a project on every system. Keeps the extension. */
export function cleanBoardAssetName(name: string): string {
  const extension = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0].toLowerCase() ?? '';
  const base = name.slice(0, name.length - extension.length).normalize('NFC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || 'image'}${extension}`;
}
