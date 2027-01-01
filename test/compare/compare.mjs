// Compares what two engines made of a model.

import path from 'node:path';

/** Differences below this share of a measure do not count. */
const TOLERANCE = 1e-4;
/**
 * Engines write coordinates with six digits. On average over a surface, this is how far
 * that moves it, as a share of the size.
 */
const ROUNDING = 5e-7;

/** Describes the first difference, or returns undefined. */
export function compareShapes(a, b) {
  if (!a || !b) return a === b ? undefined : `${a ? 'a' : 'no'} shape, but ${b ? 'a' : 'no'} shape`;
  if (a.kind !== b.kind) return `${a.kind}, but ${b.kind}`;
  const size = Math.hypot(...a.max.map((v, k) => v - a.min[k]));
  // A thin shape has little area or volume for its outline or surface, so rounding matters more.
  const boundary = a.kind === '3D' ? { volume: a.area } : { area: a.length };
  const allowed = (name) =>
    name === 'min' || name === 'max'
      ? TOLERANCE * size
      : Math.max(TOLERANCE * Math.abs(a[name]), ROUNDING * size * (boundary[name] ?? 0));
  for (const name of ['min', 'max', 'volume', 'area', 'length', 'parts', 'closed']) {
    const [x, y] = [a[name], b[name]].map((v) => [v].flat());
    const differs = x.some((v, k) => (typeof v === 'number' && name !== 'parts' ? !(Math.abs(v - y[k]) <= allowed(name)) : v !== y[k]));
    if (x[0] !== undefined && differs) return `${name} ${x.join(', ')}, but ${y.join(', ')}`;
  }
  return undefined;
}

// Files are read into the engine's file system anew each time, so their times differ.
// Minus zero is the same as zero, and so is what is not a number with its sign.
const tokenise = (csg) => csg.replace(/,? timestamp = \d+/g, '').replace(/-(?=nan\b|0(?![\d.]))/g, '').match(/[\w$.]+(?:(?<=\de)[-+]\d+)?|[^\s\w]/g) ?? [];

/** Describes the first difference between two CSG texts. Numbers may differ by a rounding error. */
export function compareCsg(a, b) {
  if (a === b) return undefined;
  if (a === undefined || b === undefined) return `${a === undefined ? 'no' : 'a'} tree, but ${b === undefined ? 'no' : 'a'} tree`;
  const [x, y] = [tokenise(a), tokenise(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const [p, q] = [Number(x[i]), Number(y[i])];
    // The engine writes six digits.
    if (Math.abs(p - q) <= Math.max(2e-5 * Math.abs(p), 1e-9)) continue;
    const context = (tokens) => tokens.slice(Math.max(0, i - 8), i + 4).join(' ') || 'nothing';
    return `"${context(x)}", but "${context(y)}"`;
  }
  return undefined;
}

/** Describes the first difference between two lists of messages. */
export function compareLogs(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `message ${i + 1}: ${a[i] ?? 'nothing'}, but ${b[i] ?? 'nothing'}`;
  }
  return undefined;
}

/** OpenSCAD writes paths as they are put together from those in the source. */
const tidyPaths = (text) => text?.replace(/\/(?:models|libraries)\/[^"',]*/g, (file) => path.posix.normalize(file));

/** What we say about polyhedra that are not proper solids, for what OpenSCAD says. It gives no place. */
const sayOpen = (log) => {
  const text = log.join('\n');
  const failed = 'WARNING: PolySet -> Manifold conversion failed: NotManifold';
  const tidy = text
    .replaceAll(`${failed}\nERROR: [manifold] Input mesh is not closed!\nERROR: [manifold] Surface_mesh -> Manifold conversion failed: NotManifold`, 'not closed')
    .replaceAll(failed, 'mended')
    .replace(/^ERROR: This (polyhedron|imported shape) is not closed.*$/gm, 'not closed')
    .replace(/^WARNING: This (polyhedron|imported shape) has faces.*$/gm, 'mended');
  return text ? tidy.split('\n') : [];
};

/** Messages about files. We say where all of them are, and what is wrong in a file. */
const tidyImport = (text) =>
  text
    .replace(/^(WARNING: Invalid dpi value).*$/, '$1')
    .replace(/^(WARNING: Unsupported DXF Entity .*?"\.) in file .*$/, '$1')
    .replace(/^(WARNING: Illegal (?:ID|value)) '[^']*' ?in ['`](.*?)'.*$/, "$1 in '$2'")
    .replace(/^WARNING: Can't open DXF file '(\/.*)'\.$/, "WARNING: Can't open import file '$1'")
    .replace(/^(WARNING: Can't open import file '[^']*\.dxf') in .*$/, '$1')
    .replace(/, import\(\) at line (\d+)(: .*)?$/, ' in line $1')
    .replace(/^(DEPRECATED: AMF import .*?|WARNING: The file '.*' couldn't be opened\.) in file .*$/, '$1')
    .replace(/^(WARNING: (?:Illegal value in|Can't read PNG image|Failed to parse file|Can't open import file) '[^']*')(?:: .*)? in file .*, line (\d+)$/, (_, what, line) => (/^WARNING: (Failed|Can't open)/.test(what) ? `${what} in line ${line}` : what))
    .replace(/^(WARNING: Illegal value in '[^']*'): .*$/, '$1')
    .replace(/^(ERROR: Unsupported file format while trying to import file) '"?(.*?)"?'(?: in line| in file .*, line) (\d+)$/, "$1 '$2' in line $3");

/** Leaves out what is not about the model, and what can be worded in another way. */
export const tidyLog = (log) =>
  sayOpen(log)
    // Said once by us, and as often as it gets in the way by OpenSCAD.
    .filter((text, i, all) => !/^(not closed|mended)$/.test(text) || all.indexOf(text) === i)
    // OpenSCAD does not say where.
    .map((text) => text.replace(/^(WARNING: Scaling a 2D object with 0 - removing object|ERROR: Children of rotate_extrude\(\) may not lie across .*?\)) in file .*$/, '$1'))
    .map((text) => tidyImport(text))
    // The camera of OpenSCAD's own window, its way to write colours, and what follows from an error that is there already.
    .filter((text) => !/^(WARNING: (Invalid color in OFF export|Viewall and autocenter disabled|Unable to convert \$vp)|Can't parse file)/.test(text))
    .map((text) => tidyPaths(text).replace(/^(ERROR: Parser error): syntax error/, '$1'));

/** The differences between two results, by aspect. */
export function compareResults(a, b) {
  const failure = (r) => r.failure ?? 'an answer';
  if (a.failure || b.failure) return a.failure === b.failure ? {} : { failure: `${failure(a)}, but ${failure(b)}` };
  const differences = {
    messages: compareLogs(tidyLog(a.log), tidyLog(b.log)),
    csg: compareCsg(tidyPaths(a.csg), tidyPaths(b.csg)),
    shape: compareShapes(a.shape, b.shape),
  };
  return Object.fromEntries(Object.entries(differences).filter(([, difference]) => difference));
}
