// The engine. Its language part turns a model into a tree of shapes, and its geometry part
// builds those.

import type { Marked, Model, Report } from '../geometry/builder';
import { type Extras, Geometry } from '../geometry/geometry.ts';
import { toText } from '../import/lines.ts';
import { runModel } from '../lang/model.ts';
import { readParameters } from '../lang/parameters.ts';
import { parseFile, type Unit } from '../lang/program.ts';
import type { TreeNode } from '../lang/tree';
import { isFont } from '../text/fonts.ts';
import { parseLogLine } from './log.ts';
import { locate, normalize } from './paths.ts';
import type { LogLine, Parameter, Project } from './protocol';

export interface LanguageResult {
  log: LogLine[];
  dataFiles: string[];
  /** Not there if the model has mistakes that kept it from running. */
  nodes?: TreeNode[];
  /** Adds to the log. */
  report: Report;
}

/** Files that did not change since the last run need not be read again. */
let units = new Map<string, Unit>();

export function runLanguage(project: Project, preview: boolean): LanguageResult {
  const { main, files, libraries, parameters } = project;
  const dataFiles = new Set<string>();
  const used = new Map<string, Unit>();
  const load = (path: string): Unit => {
    const text = String(files[path]);
    const known = used.get(path) ?? units.get(path);
    const unit = known?.file.text === text ? known : parseFile(path, text);
    used.set(path, unit);
    return unit;
  };
  const resolve = (name: string, folder: string) => normalize(name.startsWith('/') ? name : `${folder}/${name}`);
  const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
  const isThere = (path: string) => Object.hasOwn(files, path);
  const isData = (path: string) => {
    if (locate(path)) dataFiles.add(path);
    return isThere(path);
  };
  const find = (name: string, from: string, exists = isThere) =>
    [folderOf(from), ...libraries].map((folder) => resolve(name, folder)).find(exists);

  const { log, nodes, problems } = runModel(load(main), {
    resolve: (name, from) => {
      const path = find(name, from);
      return path === undefined ? undefined : load(path);
    },
    findFile: (name, from) => {
      const path = resolve(name, folderOf(from));
      return isData(path) ? path : undefined;
    },
    readFile: (path) => (isThere(path) ? toText(files[path]!) : undefined),
    findFont: (name, from) => {
      const path = find(name, from, isData);
      const content = path === undefined ? undefined : files[path];
      return content === undefined ? undefined : { path: path!, isFont: typeof content !== 'string' && isFont(content) };
    },
    specials: { $preview: preview },
    parameters,
  });
  units = used;

  const mistakes = problems.map(
    ({ message, file, foundAt }) => `ERROR: Parser error: ${message} in file ${file.path}, line ${file.position(foundAt).line + 1}`,
  );
  const toLines = (texts: string[]) => texts.flatMap((text) => parseLogLine(text) ?? []);
  const lines = toLines([...mistakes, ...log.messages.map((message) => message.text)]);
  const report: Report = (...message) => {
    const known = log.messages.length;
    log.report(...message);
    lines.push(...toLines(log.messages.slice(known).map(({ text }) => text)));
  };
  return { log: lines, nodes, dataFiles: [...dataFiles], report };
}

/** What can be changed about a model. Undefined if it has syntax errors. */
export function listParameters({ main, files }: Project): Parameter[] | undefined {
  // Only the main file has parameters, so there is no need to read the others.
  const unit = parseFile(main, String(files[main]));
  return unit.problems.length ? undefined : readParameters(unit);
}

let geometry: Geometry | undefined;

export async function buildShapes(wasm: WebAssembly.Module, nodes: TreeNode[], extras: Extras, report: Report): Promise<Model> {
  geometry ??= new Geometry(wasm);
  return geometry.build(nodes, extras, report);
}

/** The parts marked `#` and `%` of the model that was built last. */
export const buildMarked = (nodes: TreeNode[]): Marked => geometry?.buildMarked(nodes) ?? {};

/** Whether there are parts marked `#` or `%`. */
export const hasMarks = (nodes: TreeNode[]): boolean => nodes.some((node) => /[#%]/.test(node.modifiers) || hasMarks(node.children));
