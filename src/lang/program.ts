import type { Statement } from './ast';
import { type Token, type Tokens, tokenize } from './lexer.ts';
import { type Parsed, parse } from './parser.ts';
import { SourceFile, type SyntaxProblem } from './source.ts';

/** One file, understood on its own. It only depends on the text, so it can be kept while other files change. */
export interface Unit extends Parsed, Tokens {
  file: SourceFile;
}

export function parseFile(path: string, text: string): Unit {
  const file = new SourceFile(path, text);
  const tokens = tokenize(file);
  return { file, ...tokens, ...parse(tokens.tokens) };
}

/** Whether a file has only complete statements, so that it means the same wherever it is included. */
export const isComplete = (unit: Unit): boolean => !unit.problems.length && !unit.includeInside && !unit.bodyMissing;

/** Finds the file that `include <name>` or `use <name>` in the file `from` refers to. */
export type Resolve = (name: string, from: string) => Unit | undefined;

/** A model, or a file that one uses, with everything that it includes. */
export interface Program {
  /** Contains no `include`. */
  statements: Statement[];
  problems: SyntaxProblem[];
}

/**
 * Puts the included files in their places. To OpenSCAD, that is a matter of text: a
 * file may contain half a statement. Nearly all files make sense on their own though,
 * and those are taken as they are. Otherwise everything is parsed again as one text.
 */
export function link(main: Unit, resolve: Resolve): Program {
  const statements: Statement[] = [];
  return addStatements(main, statements, resolve, []) ? { statements, problems: [] } : parse(joinTokens(main, resolve, []));
}

/** Returns false if a file does not make sense on its own. */
function addStatements(unit: Unit, list: Statement[], resolve: Resolve, open: string[]): boolean {
  if (open.length > 0 ? !isComplete(unit) : unit.problems.length > 0 || unit.includeInside) return false;
  for (const statement of unit.statements) {
    if (statement.kind !== 'include') {
      list.push(statement);
      continue;
    }
    const included = find(statement.path, unit, resolve, open);
    if (included && !addStatements(included, list, resolve, [...open, included.file.path])) return false;
  }
  return true;
}

/** Files that are being included are not found again, or there would be no end to it. */
function find(name: string, from: Unit, resolve: Resolve, open: string[]): Unit | undefined {
  const unit = resolve(name, from.file.path);
  return unit && !open.includes(unit.file.path) ? unit : undefined;
}

function joinTokens(unit: Unit, resolve: Resolve, open: string[]): Token[] {
  return unit.tokens.flatMap((token) => {
    if (token.type !== 'include') return token;
    const included = find(token.text, unit, resolve, open);
    return included ? joinTokens(included, resolve, [...open, included.file.path]).slice(0, -1) : [];
  });
}
