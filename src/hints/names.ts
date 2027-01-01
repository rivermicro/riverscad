// Finds what a name stands for, across the files that a model includes and uses.

import { builtins } from './builtins.ts';
import type { Definition, FileReference, Kind, Outline, Scope } from './outline';

/** What other files need to know about one. */
export type FileNames = Pick<Outline, 'file' | 'top'>;

export interface Files {
  get(path: string): FileNames | undefined;
  /** Finds the file that `include <name>` or `use <name>` in the file `from` refers to. */
  resolve(name: string, from: string): string | undefined;
}

export type Names = Record<Kind, Map<string, Definition>>;

const newNames = (): Names => ({ variable: new Map(), function: new Map(), module: new Map() });
const isFile = (item: Definition | FileReference): item is FileReference => 'path' in item;

const BUILTINS = newNames();
for (const definition of builtins) BUILTINS[definition.kind].set(definition.name, definition);

export const isBuiltin = (definition: Definition): boolean => definition.file.path === '';

interface Program {
  names: Names;
  /** With those that are included. */
  files: Set<string>;
  uses: Set<string>;
}

/** A file with everything that it includes. The last definition of a name counts. */
function readProgram(main: string, files: Files): Program {
  const program: Program = { names: newNames(), files: new Set(), uses: new Set() };
  const visit = (path: string, open: string[]) => {
    const own = files.get(path);
    if (!own || open.includes(path)) return;
    program.files.add(path);
    for (const item of own.top) {
      if (!isFile(item)) {
        program.names[item.kind].set(item.name, item);
        continue;
      }
      const target = files.resolve(item.path, path);
      if (target === undefined) continue;
      if (item.kind === 'include') visit(target, [...open, path]);
      else program.uses.add(target);
    }
  };
  visit(main, []);
  return program;
}

/** Every name that can be used anywhere in a program. */
function namesIn(program: Program, files: Files): Names {
  const names = newNames();
  // Only functions and modules come from files that are used.
  for (const path of program.uses) {
    const used = readProgram(path, files).names;
    for (const kind of ['function', 'module'] as const) for (const [name, item] of used[kind]) names[kind].set(name, item);
  }
  for (const kind of ['variable', 'function', 'module'] as const) {
    for (const [name, item] of program.names[kind]) names[kind].set(name, item);
    for (const [name, item] of BUILTINS[kind]) if (!names[kind].has(name)) names[kind].set(name, item);
  }
  return names;
}

/** What can be used at the top level of a file. */
export const globalNames = (main: string, files: Files): Names => namesIn(readProgram(main, files), files);

/**
 * The same for a file that is a part of another model. The files of a library often rely
 * on each other, and do not say so themselves.
 */
export function namesAround(path: string, main: string, files: Files): Names | undefined {
  const seen = new Set<string>();
  const queue = [main];
  for (const root of queue) {
    if (seen.has(root)) continue;
    seen.add(root);
    const program = readProgram(root, files);
    if (program.files.has(path)) return namesIn(program, files);
    queue.push(...program.uses);
  }
  return undefined;
}

/** What is defined around a place in a file, but not at its top level, from the inside out. */
export function* localNames(scope: Scope, offset: number): Generator<Definition> {
  for (let s: Scope | undefined = scope; s?.parent; s = s.parent) {
    for (const definition of s.definitions.toReversed()) if (definition.visibleFrom <= offset) yield definition;
  }
}
