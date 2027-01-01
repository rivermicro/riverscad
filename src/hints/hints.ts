// Answers what an editor asks about a place in the code.

import { tokenize } from '../lang/lexer.ts';
import { SourceFile } from '../lang/source.ts';
import { isBuiltin, localNames, type Names } from './names.ts';
import { type Call, type Definition, type FileReference, type Kind, type Outline, readOutline, type Reference, type Scope } from './outline.ts';

/** Gives the names that the file can use at its top level, the most likely place first. */
export type FindNames = () => Names[];

// ---- Definitions

/** What the name or file at this place refers to. */
export function findDefinition(outline: Outline, offset: number, findNames: FindNames): Definition | FileReference | undefined {
  const file = outline.files.find(({ start, end }) => start <= offset && offset <= end);
  if (file) return file;
  const reference = outline.references.find(({ start, end }) => start <= offset && offset <= end);
  return reference && resolve(reference, outline, findNames);
}

function resolve(reference: Reference, outline: Outline, findNames: FindNames): Definition | undefined {
  const { role, name, start, scope, call } = reference;
  switch (role) {
    case 'member':
      return undefined;
    case 'new':
      return outline.scopes.flatMap(({ definitions }) => definitions).find((definition) => definition.start === start);
    case 'argument': {
      const param = call && findCalled(call, findNames)?.params?.find(({ definition }) => definition.name === name);
      if (param) return param.definition;
      // $fn = 50 can be given to anything.
      return name.startsWith('$') ? find(name, 'variable', scope, start, findNames) : undefined;
    }
    case 'module':
      return find(name, 'module', scope, start, findNames);
    case 'call':
      return findFunction(name, scope, start, findNames);
    case 'value':
      return find(name, 'variable', scope, start, findNames);
  }
}

function find(name: string, kind: Kind, scope: Scope, offset: number, findNames: FindNames): Definition | undefined {
  for (const definition of localNames(scope, offset)) if (definition.name === name && definition.kind === kind) return definition;
  for (const names of findNames()) {
    const found = names[kind].get(name);
    if (found) return found;
  }
  return undefined;
}

/** A variable can hold a function too, but does not hide one if it holds something else. */
function findFunction(name: string, scope: Scope, offset: number, findNames: FindNames): Definition | undefined {
  for (const definition of localNames(scope, offset)) {
    if (definition.name === name && definition.params && definition.kind !== 'module') return definition;
  }
  const variable = find(name, 'variable', scope, offset, findNames);
  if (variable?.params) return variable;
  return find(name, 'function', scope, offset, findNames) ?? variable;
}

function findCalled({ kind, name, nameStart, scope }: Call, findNames: FindNames): Definition | undefined {
  return kind === 'module' ? find(name, 'module', scope, nameStart, findNames) : findFunction(name, scope, nameStart, findNames);
}

// ---- While typing

const PLACEHOLDER = 'x';

/** The name that the cursor is in or next to. It can be empty. */
export function nameAt(text: string, offset: number): { start: number; end: number } {
  const start = offset - /\$?\w*$/.exec(text.slice(Math.max(0, offset - 1000), offset))![0].length;
  const end = offset + /^\w*/.exec(text.slice(offset, offset + 1000))![0].length;
  return { start, end };
}

/** Reads the code as if there were a name at the cursor, which shows what fits there. */
function readAt(file: SourceFile, offset: number): { outline: Outline; start: number } {
  const { text } = file;
  const { start, end } = nameAt(text, offset);
  return { outline: readOutline(new SourceFile(file.path, text.slice(0, start) + PLACEHOLDER + text.slice(end))), start };
}

export interface Completion {
  name: string;
  kind: Kind | 'keyword' | 'parameter';
  definition?: Definition;
  detail?: string;
  /** What to put first has a lower one. */
  rank: number;
  /** Whether it wants a list of arguments. */
  isCall: boolean;
}

const STATEMENTS = ['module', 'function', 'if', 'else', 'include', 'use'];
const VALUES = ['true', 'false', 'undef', 'let', 'for', 'if', 'else', 'each', 'function'];

const RANK = { argument: 0, local: 1, global: 2, builtin: 3, private: 4 };

/** The names that fit at the cursor. */
export function findCompletions(file: SourceFile, offset: number, findNames: FindNames): Completion[] {
  // A number, or a name after a digit, is not the start of any.
  const typed = /[\w$.]*$/.exec(file.text.slice(0, offset))![0];
  if (/^\.?\d/.test(typed)) return [];
  const { outline, start } = readAt(file, offset);
  const reference = outline.references.find((item) => item.start === start);
  if (!reference || reference.role === 'new' || reference.role === 'member') return [];
  const { role, scope, call } = reference;

  const found = new Map<string, Completion>();
  const add = (completion: Completion) => {
    const key = `${completion.isCall} ${completion.name}`;
    if (!found.has(key)) found.set(key, completion);
  };
  if (call) {
    const given = new Set(call.args.map(({ name }) => name));
    for (const { definition, text } of findCalled(call, findNames)?.params ?? []) {
      if (!given.has(definition.name)) add({ name: definition.name, kind: 'parameter', definition, detail: text, rank: RANK.argument, isCall: false });
    }
  }
  if (role === 'argument') return [...found.values()];

  const isStatement = role === 'module';
  const fits = ({ kind, name }: Definition) => (isStatement ? kind === 'module' || (kind === 'variable' && name.startsWith('$')) : kind !== 'module');
  const addDefinition = (definition: Definition, rank: number) => {
    if (fits(definition)) add({ name: definition.name, kind: definition.kind, definition, rank, isCall: definition.kind !== 'variable' });
  };
  for (const definition of localNames(scope, start)) addDefinition(definition, RANK.local);
  for (const names of findNames()) {
    for (const definition of [...names.variable.values(), ...names.function.values(), ...names.module.values()]) {
      const isOwn = definition.file.path === file.path;
      const rank = isBuiltin(definition) ? RANK.builtin : isOwn ? RANK.local : definition.name.startsWith('_') ? RANK.private : RANK.global;
      addDefinition(definition, rank);
    }
  }
  for (const name of isStatement ? STATEMENTS : VALUES) add({ name, kind: 'keyword', rank: RANK.builtin, isCall: false });
  return [...found.values()];
}

export interface Signature {
  definition: Definition;
  /** Which parameter the argument at the cursor is for, if any. */
  active?: number;
}

/** The function or module whose arguments are being typed. */
export function findSignature(file: SourceFile, offset: number, findNames: FindNames): Signature | undefined {
  const { outline, start } = readAt(file, offset);
  // In a comment there is no token, but in a string there is.
  if (!tokenize(outline.file).tokens.some((token) => token.start <= start && start < token.end)) return undefined;
  const call = outline.calls.findLast((item) => item.start <= start && start <= item.end);
  const definition = call && findCalled(call, findNames);
  if (!call || !definition?.params) return undefined;

  // Values without a name go to the parameters that have none yet, in order.
  const given = new Set<number>();
  let active = -1;
  for (const { start: argument, name } of call.args) {
    if (argument > start) break;
    if (name !== undefined) {
      active = definition.params.findIndex((param) => param.definition.name === name);
    } else {
      active = 0;
      while (given.has(active)) active++;
    }
    given.add(active);
  }
  return { definition, active: active >= 0 && active < definition.params.length ? active : undefined };
}

// ---- Descriptions

const MAX_LINES = 12;
const MAX_LENGTH = 80;

/** How something is called, or the value that a variable gets. */
export function describe({ kind, name, params, file, start }: Definition): string {
  if (params) return `${name}(${params.map(({ text }) => text.replace(/\s+/g, ' ')).join(', ')})`;
  if (kind !== 'variable') return `${name}()`;
  const line = /^[^;\n]*/.exec(file.text.slice(start, start + 1000))![0].trim();
  return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH)}…` : line;
}

/** What the comment above a definition says about it. */
export function findComment(definition: Definition, others: Definition[] = []): string | undefined {
  const own = commentAbove(definition.file.text, definition.from);
  if (own) return own;
  // Something can be both a function and a module, with one comment above the two.
  const twin = others.findLast((other) => other.name === definition.name && other.kind !== definition.kind && other.start < definition.start);
  return twin && commentAbove(twin.file.text, twin.from);
}

function commentAbove(text: string, from: number): string | undefined {
  const lines = text.slice(0, from).split('\n');
  if (lines.pop()!.trim()) return undefined; // something else is on the same line
  const block: string[] = [];
  if (lines.at(-1)?.trimEnd().endsWith('*/')) {
    const comment = /\/\*(?:(?!\*\/)[^])*\*\/\s*$/.exec(lines.join('\n'))?.[0] ?? '';
    // The Customizer's groups say nothing about what follows.
    if (/^\/\*\s*\[/.test(comment)) return undefined;
    block.push(...comment.trim().slice(2, -2).split('\n').map((line) => line.replace(/^\s*\*? ?/, '')));
  } else {
    while (/^\s*\/\//.test(lines.at(-1) ?? '')) block.unshift(lines.pop()!.replace(/^\s*\/\/+ ?/, ''));
  }
  // Long comments often have this line, which says enough.
  const synopsis = block.map((line) => /^\s*Synopsis:\s*(.+)/.exec(line)?.[1]).find(Boolean);
  if (synopsis) return synopsis;
  const said = block.filter((line) => !/^[\s\-=*#/]+$/.test(line)).slice(0, MAX_LINES);
  return said.join('\n').trim() || undefined;
}
