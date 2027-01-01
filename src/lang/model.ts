// Runs a model from its files: reads what they use, and reports what is wrong before it starts.

import type { Statement } from './ast';
import { Evaluator, type FileProgram } from './evaluator.ts';
import { Log } from './log.ts';
import { link, parseFile, type Resolve, type Unit } from './program.ts';
import type { SyntaxProblem } from './source';
import { findRoots, type TreeNode } from './tree.ts';
import type { Value } from './values';

export interface ModelOptions {
  resolve: Resolve;
  /** Where a data file is that is named in a source file. Undefined if there is none. */
  findFile(name: string, from: string): string | undefined;
  /** The text of a data file, or undefined if there is no such file. */
  readFile(path: string): string | undefined;
  /** Where a font file is, for `use <font.ttf>`, and whether it is one. */
  findFont(name: string, from: string): { path: string; isFont: boolean } | undefined;
  /** `$` variables that are set from the start, on top of the usual ones. */
  specials?: Record<string, Value>;
  /** Values for variables of the main file, instead of its own. */
  parameters?: Record<string, number | string | boolean | number[]>;
  seed?: number;
}

export interface ModelResult {
  log: Log;
  /** Not there if the model itself has mistakes, so that it was not run. */
  nodes?: TreeNode[];
  /** Mistakes in all files. Used files that have any count as empty. */
  problems: SyntaxProblem[];
}

const SPECIALS: Record<string, Value> = {
  $fn: 0,
  $fa: 12,
  $fs: 2,
  $t: 0,
  $preview: true,
  $vpr: [55, 0, 25],
  $vpt: [0, 0, 0],
  $vpd: 140,
  $vpf: 22.5,
};

const FONT = /\.(ttf|otf)$/i;

export function runModel(main: Unit, options: ModelOptions): ModelResult {
  const { resolve, findFile, readFile, findFont, specials, parameters = {}, seed = Date.now() >>> 0 } = options;
  const log = new Log();
  const problems: SyntaxProblem[] = [];
  const programs = new Map<Unit, FileProgram>();
  let isBroken = false;

  const load = (unit: Unit): FileProgram => {
    const known = programs.get(unit);
    if (known) return known;
    const { statements: all, problems: own } = link(unit, resolve);
    const statements = own.length ? [] : all;
    const program: FileProgram = { statements, uses: [] };
    programs.set(unit, program);
    problems.push(...own);
    if (unit === main) isBroken = own.length > 0;
    warnAboutFiles(unit, resolve, findFont, log);
    warnAboutOverwriting(statements, unit, unit === main, log);
    const uses = new Set<FileProgram>();
    for (const statement of statements) {
      const used = statement.kind === 'use' && !FONT.test(statement.path) && resolve(statement.path, statement.file.path);
      if (used) uses.add(load(used));
    }
    program.uses = [...uses];
    return program;
  };

  const program = load(main);
  if (isBroken) return { log, problems };
  // The last value counts. JSON's literals are also OpenSCAD's.
  const changes = Object.entries(parameters).map(([name, value]) => `${name} = ${JSON.stringify(value)};\n`);
  program.statements = [...program.statements, ...parseFile('/parameters', changes.join('')).statements];
  const findData = (name: string, from: string): string => {
    if (!name) return '';
    const found = findFile(name, from);
    if (found) return found;
    const atMain = findFile(name, main.file.path);
    if (!atMain) return name.startsWith('/') ? name : from.slice(0, from.lastIndexOf('/') + 1) + name;
    log.report('DEPRECATED', `Imported file (${name}) found in document root instead of relative to the importing module. This behavior is deprecated`);
    return atMain;
  };
  const nodes = new Evaluator({ log, specials: { ...SPECIALS, ...specials }, findFile: findData, readFile, seed }).run(program);
  const roots = findRoots(nodes);
  // The same one can be there several times, as in a loop.
  const other = roots.find(({ source }) => source !== roots[0]!.source);
  if (other) log.report('WARNING', 'More than one Root Modifier (!)', other.source);
  return { log, nodes: roots.length ? [roots[0]!] : nodes, problems };
}

/** What is odd in the text itself, and files that are not there, in the order of the text. */
function warnAboutFiles(main: Unit, resolve: Resolve, findFont: ModelOptions['findFont'], log: Log): void {
  const visit = (unit: Unit, open: string[]) => {
    const { path } = unit.file;
    const warnings = unit.warnings.map((warning) => ({
      at: warning.start,
      run: () => log.report(warning.isDeprecated ? 'DEPRECATED' : 'WARNING', warning.message, warning),
    }));
    const references = unit.tokens.flatMap((token) => {
      const { type, text: name, file, end } = token;
      if (type !== 'include' && type !== 'use') return [];
      const run = () => {
        const place = { file, start: end - 1, end };
        if (type === 'use' && FONT.test(name)) {
          const font = findFont(name, path);
          if (!font) {
            log.report('WARNING', `Can't open library '${name}'.`, place);
            log.report('ERROR', `Can't read font with path '${name}'`);
          } else if (!font.isFont) log.report('WARNING', `Can't register font '${font.path}'`, place);
          return;
        }
        const found = resolve(name, path);
        const isOpen = !!found && open.includes(found.file.path);
        if (found && (type === 'use' || !isOpen)) {
          if (type === 'include') visit(found!, [...open, found!.file.path]);
          return;
        }
        log.report('WARNING', type === 'use' ? `Can't open library '${name}'.` : `Can't find include file '${name}'.`, place);
      };
      return { at: end, run };
    });
    for (const { run } of [...warnings, ...references].sort((a, b) => a.at - b.at)) run();
  };
  visit(main, []);
}

/** Variables that get more than one value in the same scope, of which only the last counts. */
function warnAboutOverwriting(statements: Statement[], unit: Unit, isMain: boolean, log: Log): void {
  const first = new Map<string, Statement>();
  for (const node of statements) {
    if (node.kind === 'assignment') {
      const earlier = first.get(node.name);
      first.set(node.name, node);
      // It is common to include defaults, and then to set something else.
      if (earlier?.file !== unit.file) continue;
      const where = isMain && node.file === earlier.file ? '' : ` of "${earlier.file.path}"`;
      const line = earlier.file.position(earlier.start).line + 1;
      log.report('WARNING', `"${node.name}" was assigned on line ${line}${where} but was overwritten`, node);
    } else if (node.kind === 'moduleDefinition') {
      warnAboutOverwriting(node.body, unit, isMain, log);
    } else if (node.kind === 'moduleCall') {
      warnAboutOverwriting(node.children, unit, isMain, log);
    } else if (node.kind === 'ifStatement') {
      warnAboutOverwriting(node.then, unit, isMain, log);
      if (node.else) warnAboutOverwriting(node.else, unit, isMain, log);
    }
  }
}
