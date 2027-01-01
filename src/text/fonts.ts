// Finds the font that a text asks for, such as "Liberation Sans:style=Bold".

import { Font, readNames } from './font.ts';
import { type FontPattern, type Range, readPattern } from './pattern.ts';

/** What the fonts we have are known as too. A project can still bring the real ones. */
const SUBSTITUTES: Record<string, string> = {
  arial: 'liberationsans',
  helvetica: 'liberationsans',
  'sans-serif': 'liberationsans',
  sans: 'liberationsans',
  timesnewroman: 'liberationserif',
  times: 'liberationserif',
  serif: 'liberationserif',
  couriernew: 'liberationmono',
  courier: 'liberationmono',
  monospace: 'liberationmono',
  mono: 'liberationmono',
};
/** For names that nobody knows. */
const DEFAULT_FAMILY = 'liberationsans';

/** What is compared to choose a font. */
interface Face {
  font: Font;
  families: string[];
  styles: string[];
  slant: number;
  weight: number;
  width: number;
}

export class FontLibrary {
  private readonly files: Record<string, Uint8Array>;
  private readonly chosen = new Map<string, Font | undefined>();
  private faces?: Face[];

  /** Font files by any name. They are read when the first text needs one. Files that are not fonts are left out. */
  constructor(files: Record<string, Uint8Array>) {
    this.files = files;
  }

  /** The font that fits best. There is none only if the pattern makes no sense, or if there are no fonts at all. */
  find(pattern: string): Font | undefined {
    if (!this.chosen.has(pattern)) {
      const wanted = readPattern(pattern);
      this.chosen.set(pattern, wanted && this.choose(wanted));
    }
    return this.chosen.get(pattern);
  }

  private choose(wanted: FontPattern): Font | undefined {
    this.faces ??= Object.values(this.files).flatMap((file) => readFace(file) ?? []);
    const families = [...wanted.families.flatMap((name) => [toKey(name), SUBSTITUTES[toKey(name)] ?? []].flat()), DEFAULT_FAMILY];
    const styles = wanted.styles.map((style) => style.toLowerCase());
    let best: { font: Font; distances: number[] } | undefined;
    for (const face of this.faces) {
      // The first difference decides.
      const distances = [
        wanted.characters.filter((code) => !face.font.glyphOf(code)).length,
        placeOf(face.families, families),
        placeOf(face.styles, styles),
        distanceTo(face.slant, wanted.slants, 0),
        distanceTo(face.weight, wanted.weights, 80),
        distanceTo(face.width, wanted.widths, 100),
      ];
      const first = best && distances.findIndex((distance, i) => distance !== best!.distances[i]);
      if (!best || (first !== -1 && distances[first!]! < best.distances[first!]!)) best = { font: face.font, distances };
    }
    return best?.font;
  }
}

/** Whether a file is a font that text() can use. */
export function isFont(file: Uint8Array): boolean {
  return readFace(file) !== undefined;
}

function readFace(file: Uint8Array): Face | undefined {
  try {
    const font = new Font(file);
    const { families, styles } = readNames(font);
    if (!families.length) return undefined;
    return { font, families: families.map(toKey), styles: styles.map((style) => style.toLowerCase()), ...readLook(font, styles.join(' ')) };
  } catch {
    return undefined;
  }
}

/** Names are the same whatever their case and spaces. */
const toKey = (family: string) => family.toLowerCase().replaceAll(' ', '');

/** Where the first name that a font has is in a list of names. */
function placeOf(names: string[], wanted: string[]): number {
  const place = wanted.findIndex((name) => names.includes(name));
  // Of names that fit as well, the first one of a font is its main one.
  return place < 0 ? wanted.length : place + names.indexOf(wanted[place]!) / (names.length + 1);
}

function distanceTo(value: number, wanted: Range[], usual: number): number {
  const ranges = wanted.length ? wanted : [[usual, usual] as Range];
  // If several are as near, the first one counts.
  return Math.min(...ranges.map(([from, to], i) => Math.max(from - value, value - to, 0) + i / 1000));
}

/** Weights in font files, and the numbers that patterns have for them. */
const WEIGHTS = [[0, 0], [100, 0], [200, 40], [300, 50], [350, 55], [380, 75], [400, 80], [500, 100], [600, 180], [700, 200], [800, 205], [900, 210], [1000, 215]] as const; // prettier-ignore
const WIDTHS = [100, 50, 63, 75, 87, 100, 113, 125, 150, 200];

/** How slanted, heavy and wide a font says it is. */
function readLook(font: Font, styles: string): Pick<Face, 'slant' | 'weight' | 'width'> {
  const os2 = font.table('OS/2');
  const flags = os2 && os2.byteLength >= 64 ? os2.getUint16(62) : 0;
  const macStyle = font.table('head')!.getUint16(44);
  const isOblique = (flags & 0x200) !== 0 || /oblique/i.test(styles);
  const isItalic = (flags & 1) !== 0 || (macStyle & 2) !== 0 || /italic/i.test(styles);
  const isBold = (flags & 0x20) !== 0 || (macStyle & 1) !== 0;
  const given = os2?.getUint16(4) || (isBold ? 700 : 400);
  return {
    slant: isOblique ? 110 : isItalic ? 100 : 0,
    weight: toWeight(given < 10 ? given * 100 : given), // some fonts count from 1 to 9
    width: WIDTHS[os2?.getUint16(6) ?? 5] ?? 100,
  };
}

function toWeight(given: number): number {
  const next = WEIGHTS.findIndex(([from]) => from >= given);
  if (next < 0) return 215;
  const [from, low] = WEIGHTS[Math.max(next - 1, 0)]!;
  const [to, high] = WEIGHTS[next]!;
  return to === from ? high : low + ((given - from) * (high - low)) / (to - from);
}
