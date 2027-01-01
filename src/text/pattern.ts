// Reads the names of fonts as text() has them: "Family,Other family-12:bold:style=Italic:fontfeatures=-liga".
// https://www.freedesktop.org/software/fontconfig/fontconfig-user.html, "Font Patterns"

import type { FeatureSetting } from './shape';

/** A number is a range from itself to itself. */
export type Range = [number, number];

export interface FontPattern {
  families: string[];
  styles: string[];
  slants: Range[];
  weights: Range[];
  widths: Range[];
  /** Codes of characters that the font should have. */
  characters: number[];
  /** Undefined if there is no setting for them. */
  features?: FeatureSetting[];
}

const SLANTS = { roman: 0, italic: 100, oblique: 110 };
const WEIGHTS = {
  thin: 0, extralight: 40, ultralight: 40, light: 50, demilight: 55, semilight: 55, book: 75, regular: 80, normal: 80, medium: 100,
  demibold: 180, semibold: 180, bold: 200, extrabold: 205, ultrabold: 205, black: 210, heavy: 210, extrablack: 215, ultrablack: 215,
}; // prettier-ignore
const WIDTHS = {
  ultracondensed: 50, extracondensed: 63, condensed: 75, semicondensed: 87, normal: 100,
  semiexpanded: 113, expanded: 125, extraexpanded: 150, ultraexpanded: 200,
}; // prettier-ignore

/** What a pattern can name without changing which font is taken. Other names are mistakes. */
const WITHOUT_EFFECT = new Set(
  ('aspect pixelsize spacing foundry antialias hinting hintstyle verticallayout autohint globaladvance file index rasterizer outline scalable ' +
    'color scale dpi rgba minspace lang fontversion capability embolden namelang prgname postscriptname symbol familylang stylelang fullname ' +
    'fullnamelang hash embeddedbitmap decorative lcdfilter fontvariations variable fonthashint order matrix namedinstance fontwrapper desktop').split(' '),
);

/** More characters than this in one range say nothing about a font. */
const MAX_CHARACTERS = 0x110000;

/** Undefined if the pattern has names or numbers that make no sense. */
export function readPattern(pattern: string): FontPattern | undefined {
  const [name = '', ...settings] = split(pattern.trimEnd(), ':');
  const result: FontPattern = { families: [], styles: [], slants: [], weights: [], widths: [], characters: [] };
  // After a dash comes a size, which text() has its own option for.
  result.families.push(...readList(split(name, '-')[0]!).filter((family) => family));
  for (const setting of settings) {
    if (!readSetting(setting, result)) return undefined;
  }
  return result;
}

function readSetting(setting: string, result: FontPattern): boolean {
  const [name, ...rest] = split(setting, '=');
  const key = unescape(name!).trimStart();
  if (!rest.length) {
    addWord(key, result);
    return true;
  }
  const value = rest.join('=');
  const addNumbers = (list: Range[], names: Record<string, number>): boolean => {
    const ranges = readList(value).map((text) => readRange(text, names));
    list.push(...ranges.filter((range) => range !== undefined));
    return ranges.every((range) => range !== undefined);
  };
  switch (key) {
    case 'family':
      result.families.push(...readList(value).filter((family) => family));
      return true;
    case 'style':
      result.styles.push(...readList(value).filter((style) => style));
      return true;
    case 'slant':
      result.slants.push(...readList(value).map((text): Range => readRange(text, SLANTS) ?? [0, 0])); // here mistakes are fine
      return true;
    case 'weight':
      return addNumbers(result.weights, WEIGHTS);
    case 'width':
      return addNumbers(result.widths, WIDTHS);
    case 'size':
      return addNumbers([], {});
    case 'charset':
      return addCharacters(value, result.characters);
    case 'fontfeatures':
      // Several are divided by semicolons. Of a list with commas, and of several settings, only the first counts.
      result.features ??= split(readList(value)[0]!, ';').flatMap((text) => readFeature(text) ?? []);
      return true;
    default:
      return WITHOUT_EFFECT.has(key);
  }
}

/** A word on its own, such as "bold". Unknown ones do nothing. */
function addWord(word: string, { slants, weights, widths }: FontPattern): void {
  const key = word.toLowerCase();
  const meanings: [Record<string, number>, Range[]][] = [[SLANTS, slants], [WEIGHTS, weights], [WIDTHS, widths]]; // prettier-ignore
  const [names, list] = meanings.find(([names]) => Object.hasOwn(names, key)) ?? [];
  if (names) list!.push([names[key]!, names[key]!]);
}

/** Nothing counts as 0. */
function readRange(text: string, names: Record<string, number>): Range | undefined {
  const range = /^\[\s*(\S+)\s+(\S+)\s*\]$/.exec(text);
  const [from, to] = (range ? [range[1]!, range[2]!] : [text, text]).map((part) => {
    const key = part.toLowerCase();
    if (Object.hasOwn(names, key)) return names[key]!;
    return /\s/.test(key) ? NaN : Number(key);
  });
  return Number.isNaN(from) || Number.isNaN(to) ? undefined : [from!, to!];
}

/** Codes and ranges of them, such as "41-5a 61". */
function addCharacters(text: string, characters: number[]): boolean {
  for (const part of text.split(/[\s,]+/)) {
    if (!part) continue;
    const match = /^(?:0x)?([\da-f]+)(?:-(?:0x)?([\da-f]+))?$/i.exec(part);
    if (!match) return false;
    const from = parseInt(match[1]!, 16);
    const to = match[2] ? parseInt(match[2], 16) : from;
    if (from > to || to >= MAX_CHARACTERS) return false;
    for (let code = from; code <= to; code++) characters.push(code);
  }
  return true;
}

/** Such as "+liga", "-liga", "liga=0", "ss01=2" or "liga on". Undefined if it is none. */
function readFeature(text: string): FeatureSetting | undefined {
  const match = /^\s*([+-]?)\s*(["']?)(\w{1,4})\2(?:\[\])?\s*(?:=?\s*([+-]?\d+|on|off))?\s*$/i.exec(text);
  if (!match) return undefined;
  const [, sign, , tag, value] = match;
  const number = value === undefined ? (sign === '-' ? 0 : 1) : /\d/.test(value) ? Number(value) : value.toLowerCase() === 'on' ? 1 : 0;
  return { tag: tag!.padEnd(4), value: number };
}

/** Splits text, but not where a backslash comes first. */
function split(text: string, separator: string): string[] {
  const parts = [''];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === separator) parts.push('');
    else parts[parts.length - 1] += text[i] === '\\' && i + 1 < text.length ? text[i]! + text[++i]! : text[i]!;
  }
  return parts;
}

const unescape = (text: string) => text.replace(/\\(.)/gs, '$1');

/** Spaces count, but not at the start. */
const readList = (text: string) => split(text, ',').map((part) => unescape(part).trimStart());
