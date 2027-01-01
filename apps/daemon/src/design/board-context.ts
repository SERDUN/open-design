import {
  isDesignBoardFileName,
  parseDesignBoardText,
  relatedOnDesignBoard,
} from '@open-design/contracts';
import { listFiles, readProjectFile } from '../projects.js';

interface ProjectFileEntry {
  name: string;
  mtime: number;
}

const MAX_TEXT = 2_000;

/**
 * What people connected to these files with arrows on the project's boards, as
 * a prompt section. Empty when nothing is connected.
 */
export async function boardContextHint(
  attached: readonly string[],
  projectFiles: readonly ProjectFileEntry[],
  readText: (name: string) => Promise<string>,
): Promise<string> {
  if (attached.length === 0) return '';
  const mtimes = new Map(projectFiles.map((file) => [file.name, file.mtime]));
  /** A sketch is a list of strokes; its exported image, if current, shows more. */
  const named = (file: string) => {
    const picture = /\.sketch\.json$/i.test(file) ? file.replace(/\.sketch\.json$/i, '.png') : '';
    return (mtimes.get(picture) ?? -1) >= (mtimes.get(file) ?? 0) ? `\`${file}\` (how it looks: \`${picture}\`)` : `\`${file}\``;
  };
  const lines: string[] = [];
  for (const { name } of projectFiles.filter((file) => isDesignBoardFileName(file.name))) {
    let board;
    try {
      board = parseDesignBoardText(await readText(name)).board;
    } catch {
      // A board that cannot be read connects nothing.
      continue;
    }
    for (const file of new Set(attached)) {
      const { files, texts } = relatedOnDesignBoard(board, file);
      const present = files.filter((entry) => mtimes.has(entry));
      if (present.length === 0 && texts.length === 0) continue;
      lines.push(`- On \`${name}\`, \`${file}\` is connected to:`);
      for (const entry of present) lines.push(`  - ${named(entry)}`);
      for (const text of texts) lines.push(`  - note: ${JSON.stringify(text.slice(0, MAX_TEXT))}`);
    }
  }
  if (lines.length === 0) return '';
  return [
    'Design board connections (arrows the user drew between files and notes):',
    ...lines,
    'They say what the page is based on. Read the connected files before you design or change it, follow them together with the notes, and leave those files themselves unchanged unless asked.',
  ].join('\n');
}

/** The same for what a chat request attaches: files, and comments on pages. */
export async function projectBoardContext(
  projectsDir: string,
  project: { id: string; metadata?: unknown } | null,
  attachments: unknown,
  commentAttachments: unknown,
): Promise<string> {
  const attached = [
    ...(Array.isArray(attachments) ? attachments : []),
    ...(Array.isArray(commentAttachments) ? commentAttachments.map((comment) => comment?.filePath) : []),
  ].filter((file): file is string => typeof file === 'string' && file !== '');
  if (!project || attached.length === 0) return '';
  try {
    return await boardContextHint(
      attached,
      await listFiles(projectsDir, project.id, { metadata: project.metadata }),
      async (name) => (await readProjectFile(projectsDir, project.id, name, project.metadata)).buffer.toString('utf8'),
    );
  } catch (error) {
    // The request itself is complete without it.
    console.warn('[boards] could not read what is connected to the attached files', error);
    return '';
  }
}
