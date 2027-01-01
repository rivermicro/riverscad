import { posix as path } from 'path';
import type { Project } from './engine/protocol';

// Files are addressed by where they will sit in the engine's file system: the
// workspace folder at /project, and each library folder at /libraries/<n>.
export const PROJECT_MOUNT = '/project/';
export const libraryMount = (index: number): string => `/libraries/${index}/`;

/** The paths named by `include <...>` and `use <...>`, ignoring comments and strings. */
export function findReferences(source: string): string[] {
  const token = /"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\/|\b(?:include|use)\s*<([^>\n]+)>/g;
  const names = Array.from(source.matchAll(token), (m) => m[1]?.trim());
  // `use` also loads fonts, which are not source files.
  return names.filter((name): name is string => !!name && !/\.(ttf|otf|ttc)$/i.test(name));
}

/**
 * Where a file named in the file `from` can be, in the order of OpenSCAD: next to that
 * file, and then in each library folder. Never outside those folders.
 */
export function candidates(name: string, from: string, libraryCount: number): string[] {
  if (path.isAbsolute(name)) return [];
  const libraries = Array.from({ length: libraryCount }, (_, i) => libraryMount(i));
  const home = [PROJECT_MOUNT, ...libraries].find((mount) => from.startsWith(mount))!;
  return [
    [home, path.join(path.dirname(from), name)],
    ...libraries.map((mount) => [mount, path.join(mount, name)]),
  ].flatMap(([mount, target]) => (target.startsWith(mount) ? [target] : [])); // or it climbed out with ../
}

export interface Collected {
  project: Omit<Project, 'dataFiles'>;
  /** Every path that was looked for, including missing ones: a change to any matters. */
  dependencies: Set<string>;
}

/** Gathers a model and everything it includes or uses, directly or not. */
export async function collectSources(
  main: string,
  text: string,
  libraryCount: number,
  read: (path: string) => Promise<string | undefined>,
): Promise<Collected> {
  const libraries = Array.from({ length: libraryCount }, (_, i) => libraryMount(i));
  const files: Record<string, string> = { [main]: text };
  const reads = new Map<string, Promise<string | undefined>>([[main, Promise.resolve(text)]]);

  const load = (file: string) => {
    let content = reads.get(file);
    if (!content) reads.set(file, (content = read(file)));
    return content;
  };

  const visit = async (from: string, source: string): Promise<void> => {
    await Promise.all(
      findReferences(source).map(async (name) => {
        for (const target of candidates(name, from, libraryCount)) {
          const content = await load(target);
          if (content === undefined) continue;
          if (!(target in files)) {
            files[target] = content;
            await visit(target, content);
          }
          return;
        }
        // Not found anywhere: the engine reports it, with a line number.
      }),
    );
  };
  await visit(main, text);
  return { project: { main, files, libraries }, dependencies: new Set(reads.keys()) };
}
