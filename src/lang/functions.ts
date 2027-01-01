// The built-in functions. They take their arguments in order and ignore names.

import { Random } from './random.ts';
import * as trigonometry from './trigonometry.ts';
import { characterAt, FunctionValue, isEqual, print, Range, textLength, toCharacters, toText, typeName, type Value } from './values.ts';

/** What a function may need to know about the run it is part of. */
export interface FunctionContext {
  warn(message: string, hasPlace?: boolean): void;
  /** Where a data file is. */
  findFile(name: string): string;
  /** The text of a data file, or undefined if there is no such file. */
  readFile(path: string): string | undefined;
  random: Random;
  /** The names of the modules that are running, the innermost last. */
  moduleStack: string[];
  /** Set when a result depends on more than the arguments. */
  impure: boolean;
}

export type BuiltinFunction = (args: Value[], context: FunctionContext) => Value;

const VERSION = [2026, 1, 2];

/** A loop goes through fewer values than this. */
export const MAX_RANGE = 1_000_000;

export const functions = new Map<string, BuiltinFunction>();

/** Defines a function that takes a number of arguments between two limits. */
function define(name: string, least: number, most: number, run: BuiltinFunction, expected = least === most ? `${least}` : most - least > 1 ? `between ${least} and ${most}` : `${least} or ${most}`): void {
  functions.set(name, (args, context) => {
    if (args.length >= least && args.length <= most) return run(args, context);
    context.warn(`${name}() number of parameters does not match: expected ${expected}, found ${args.length}`);
    return undefined;
  });
}

const mismatch = (name: string, place: string, expected: string, value: Value) =>
  `${name}() parameter could not be converted: ${place}: expected ${expected}, found ${typeName(value)} (${print(value)})`;

/** Defines a function of numbers. */
function defineNumeric(name: string, run: (...args: number[]) => number, count = 1, most = count, expected?: string): void {
  const check: BuiltinFunction = (args, { warn }) => {
    const wrong = args.findIndex((arg) => typeof arg !== 'number');
    if (wrong < 0) return run(...(args as number[]));
    warn(mismatch(name, `argument ${wrong}`, 'number', args[wrong]));
    return undefined;
  };
  define(name, count, most, check, expected);
}

defineNumeric('abs', Math.abs);
defineNumeric('sign', (x) => (x > 0 ? 1 : x < 0 ? -1 : 0));
defineNumeric('sin', trigonometry.sin);
defineNumeric('cos', trigonometry.cos);
defineNumeric('tan', trigonometry.tan);
defineNumeric('asin', trigonometry.asin);
defineNumeric('acos', trigonometry.acos);
defineNumeric('atan', trigonometry.atan);
defineNumeric('atan2', trigonometry.atan2, 2);
defineNumeric('floor', Math.floor);
defineNumeric('ceil', Math.ceil);
// Halves go away from zero.
defineNumeric('round', (x) => {
  const whole = Math.trunc(x);
  return Math.abs(x - whole) >= 0.5 ? whole + Math.sign(x) : whole;
});
defineNumeric('sqrt', Math.sqrt);
defineNumeric('exp', Math.exp);
defineNumeric('ln', Math.log);
defineNumeric('pow', (x, y) => (x === 1 ? 1 : x ** y), 2);
defineNumeric('log', (x, y) => (y === undefined ? Math.log(x) / Math.LN10 : Math.log(y) / Math.log(x)), 1, 2, '2');

for (const [name, better] of Object.entries({
  min: (a: number, b: number) => a < b,
  max: (a: number, b: number) => a > b,
})) {
  const pick = (values: number[]) => values.reduce((best, value) => (better(value, best) ? value : best));
  functions.set(name, (args, { warn }) => {
    const [first] = args;
    if (!args.length) {
      warn(`${name}() number of parameters does not match: expected at least 1, found 0`);
    } else if (args.length === 1 && Array.isArray(first)) {
      const wrong = first.findIndex((item) => typeof item !== 'number');
      if (!first.length) warn(`${name}() number of parameters does not match: expected at least 1 vector element, found 0`);
      else if (wrong < 0) return pick(first as number[]);
      else warn(mismatch(name, `vector element ${wrong}`, 'number', first[wrong]));
    } else {
      const wrong = args.findIndex((arg) => typeof arg !== 'number');
      if (wrong < 0) return pick(args as number[]);
      warn(mismatch(name, `argument ${wrong}`, 'number', args[wrong]));
    }
    return undefined;
  });
}

define('norm', 1, 1, ([list], { warn }) => {
  if (!Array.isArray(list)) {
    warn(mismatch('norm', 'argument 0', 'vector', list));
    return undefined;
  }
  let sum = 0;
  for (const item of list) {
    if (typeof item !== 'number') {
      warn('Incorrect arguments to norm()');
      return undefined;
    }
    sum += item * item;
  }
  return Math.sqrt(sum);
});

define('cross', 2, 2, (args, { warn }) => {
  const wrong = args.findIndex((arg) => !Array.isArray(arg));
  if (wrong >= 0) {
    warn(mismatch('cross', `argument ${wrong}`, 'vector', args[wrong]));
    return undefined;
  }
  const [a, b] = args as [Value[], Value[]];
  if (a.length === 2 && b.length === 2) {
    const [x, y, u, v] = [...a, ...b];
    if (typeof x === 'number' && typeof y === 'number' && typeof u === 'number' && typeof v === 'number') return x * v - y * u;
    warn('Invalid value in parameter vector for cross()');
    return undefined;
  }
  if (a.length !== 3 || b.length !== 3) {
    warn('Invalid vector size of parameter for cross()');
    return undefined;
  }
  for (let i = 0; i < 3; i++) {
    for (const value of [a[i], b[i]]) {
      const problem = typeof value !== 'number' ? '' : Number.isNaN(value) ? ' (NaN)' : Number.isFinite(value) ? undefined : ' (INF)';
      if (problem === undefined) continue;
      warn(`Invalid value${problem} in parameter vector for cross()`);
      return undefined;
    }
  }
  const [[x, y, z], [u, v, w]] = [a, b] as [number, number, number][] as [[number, number, number], [number, number, number]];
  return [y * w - z * v, z * u - x * w, x * v - y * u];
});

// ---- Lists and text

define('len', 1, 1, ([value], { warn }) => {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'string') return textLength(value);
  warn(mismatch('len', 'argument 0', 'string', value));
  return undefined;
});

functions.set('concat', (args) => args.flatMap((arg) => arg as Value[]));
functions.set('str', (args) => (args.length === 1 ? toText(args[0]) : args.map(toText).join('')));

functions.set('chr', (args) => {
  const toCharacter = (value: Value): string => {
    if (Array.isArray(value)) return value.map(toCharacter).join('');
    if (value instanceof Range) return value.length < MAX_RANGE ? [...rangeValues(value)].map(toCharacter).join('') : '';
    if (typeof value !== 'number' || !(value >= 1 && value < 0x110000) || (value >= 0xd800 && value < 0xe000)) return '';
    return String.fromCodePoint(Math.trunc(value));
  };
  return args.map(toCharacter).join('');
});

define('ord', 1, 1, ([text], { warn }) => {
  if (typeof text === 'string') return text.codePointAt(0);
  warn(mismatch('ord', 'argument 0', 'string', text));
  return undefined;
});

export function* rangeValues(range: Range): Generator<number> {
  for (let i = 0; i < range.length; i++) yield range.at(i);
}

// ---- Tables

const toPair = (entry: Value): [number, number] | undefined =>
  Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'number' && typeof entry[1] === 'number' ? (entry as [number, number]) : undefined;

define('lookup', 2, 2, ([key, table], { warn }) => {
  if (typeof key !== 'number') warn(mismatch('lookup', 'argument 0', 'number', key));
  else if (!Number.isFinite(key)) warn(`lookup(${print(key)}, ...) first argument is not a number`);
  else if (!Array.isArray(table)) warn(mismatch('lookup', 'argument 1', 'vector', table));
  else return interpolate(key, table);
  return undefined;
});

function interpolate(key: number, table: Value[]): Value {
  if (!toPair(table[0])) return undefined;
  // The closest entries on both sides. Outside the table, that is the same one twice.
  let below: [number, number] | undefined;
  let above: [number, number] | undefined;
  for (const entry of table) {
    const pair = toPair(entry);
    if (!pair) continue;
    if (pair[0] <= key && (!below || pair[0] > below[0])) below = pair;
    if (pair[0] >= key && (!above || pair[0] < above[0])) above = pair;
  }
  if (!below || !above) return (below ?? above)![1];
  if (above[0] === below[0]) return below[1];
  const share = (key - below[0]) / (above[0] - below[0]);
  return above[1] * share + below[1] * (1 - share);
}

define('search', 2, 4, ([wanted, table, most = 1, column = 0], { warn }) => {
  const limit = typeof most === 'number' ? Math.trunc(most) : 1;
  const index = typeof column === 'number' ? Math.trunc(column) : 0;
  const withLimit = (found: number[]) => (limit > 0 ? found.slice(0, limit) : found);

  if (typeof wanted === 'string') {
    if (typeof table === 'string') {
      const characters = toCharacters(table);
      return collect(toCharacters(wanted).map((character) => withLimit(indexes(characters, (c) => c === character))), limit, false);
    }
    if (!Array.isArray(table)) return [];
    const results: number[][] = [];
    for (const character of toCharacters(wanted)) {
      const found: number[] = [];
      for (const [i, entry] of table.entries()) {
        if (!Array.isArray(entry) || entry.length <= index) {
          warn(`Invalid entry in search vector at index ${i}, required number of values in the entry: ${index + 1}. Invalid entry: ${print(entry)}`);
          return [];
        }
        if (entry[index] !== character) continue;
        found.push(i);
        if (limit > 0 && found.length >= limit) break;
      }
      results.push(found);
    }
    return collect(results, limit, false);
  }
  const items = Array.isArray(table) ? table : [];
  const matches = (value: Value) => (entry: Value) =>
    isEqual(entry, value) || (Array.isArray(entry) && entry.length > index && isEqual(entry[index], value));
  if (typeof wanted === 'number') return withLimit(indexes(items, matches(wanted)));
  if (Array.isArray(wanted)) return collect(wanted.map((value) => withLimit(indexes(items, matches(value)))), limit, true);
  return undefined;
});

const indexes = <T>(list: T[], test: (item: T) => boolean) => list.flatMap((item, i) => (test(item) ? [i] : []));

/** With one result for each thing to find, those are not in lists of their own. */
const collect = (results: number[][], limit: number, keepMissing: boolean): Value =>
  limit === 1 ? results.flatMap((found): Value[] => (found.length ? [found[0]] : keepMissing ? [[]] : [])) : results;

// ---- Random numbers

const LARGEST = Number.MAX_VALUE / 2;

define('rands', 3, 4, (args, context) => {
  const wrong = args.findIndex((arg) => typeof arg !== 'number');
  context.impure = true;
  if (wrong >= 0) {
    context.warn(mismatch('rands', `argument ${wrong}`, 'number', args[wrong]));
    return undefined;
  }
  const [from, to, count, seed] = args as [number, number, number, number | undefined];
  const limit = (value: number, what: string) => {
    if (Number.isFinite(value)) return value;
    context.warn(`rands() range ${what} cannot be infinite`);
    const limited = what === 'min' ? -LARGEST : LARGEST;
    context.warn(`resetting to ${BigInt(limited)}.000000`, false);
    return limited;
  };
  const a = limit(from, 'min');
  const b = limit(to, 'max');
  const [low, high] = a < b ? [a, b] : [b, a];
  if (seed !== undefined) context.random.seed(toSeed(seed));
  let amount = Math.trunc(Math.abs(count));
  if (!Number.isFinite(count)) {
    context.warn('rands() cannot create an infinite number of results');
    context.warn('resetting number of results to 1', false);
    amount = 1;
  }
  return Array.from({ length: amount }, () => (low === high ? low : low + context.random.value() * (high - low)));
});

/** The remainder of a division by a prime number. Halves are what gives one when doubled, and so on. */
function toSeed(seed: number): number {
  if (!Number.isFinite(seed)) return Number.isNaN(seed) ? 0 : seed > 0 ? 314159 : -314159;
  let whole = Math.abs(seed);
  let halvings = 0;
  for (; !Number.isInteger(whole); halvings++) whole *= 2;
  let result = BigInt(whole) % SEED_PRIME;
  for (; halvings > 0; halvings--) result = (result * ONE_HALF) % SEED_PRIME;
  return Number(seed < 0 ? -result : result) >>> 0;
}
const SEED_PRIME = 2n ** 31n - 1n;
const ONE_HALF = 2n ** 30n;

// ---- Questions about values

const QUESTIONS: Record<string, (value: Value) => boolean> = {
  is_undef: (value) => value === undefined,
  is_bool: (value) => typeof value === 'boolean',
  is_num: (value) => typeof value === 'number' && !Number.isNaN(value),
  is_string: (value) => typeof value === 'string',
  is_list: (value) => Array.isArray(value),
  is_function: (value) => value instanceof FunctionValue,
};
for (const [name, test] of Object.entries(QUESTIONS)) define(name, 1, 1, ([value]) => test(value));

// ---- Questions about the program

functions.set('version', () => VERSION);
functions.set('version_num', ([version = VERSION]) => {
  const [year, month, day] = Array.isArray(version) ? version : [];
  if (typeof year !== 'number' || typeof month !== 'number') return undefined;
  return year * 10000 + month * 100 + (typeof day === 'number' ? day : 0);
});

functions.set('parent_module', (args, context) => {
  const { warn, moduleStack } = context;
  context.impure = true; // differs from call to call
  const [index = 1] = args;
  if (args.length > 1) {
    warn(`parent_module() number of parameters does not match: expected 0 or 1, found ${args.length}`);
  } else if (typeof index !== 'number') {
    warn(mismatch('parent_module', 'argument 0', 'number', index));
  } else if (index < 0) {
    warn(`Negative parent module index (${Math.trunc(index)}) not allowed`);
  } else if (index >= moduleStack.length) {
    warn(`Parent module index (${Math.trunc(index)}) greater than the number of modules on the stack`);
  } else {
    return moduleStack[moduleStack.length - 1 - Math.trunc(index)];
  }
  return undefined;
});

export { characterAt };

/** These exist in OpenSCAD, but only for those who turn them on. */
export const EXPERIMENTAL = new Set(['import', 'object', 'is_object', 'has_key', 'textmetrics', 'fontmetrics']);
