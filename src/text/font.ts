// Reads TrueType and OpenType font files: which glyph belongs to a character, how wide it is, and its outline.
// Everything is read when it is first needed. https://learn.microsoft.com/typography/opentype/spec/

import type { Vector2 } from '../lang/tree';
import { CffOutlines } from './cff.ts';

/** Lengths in text are whole numbers of this many per text size. */
export const UNITS_PER_SIZE = 100000;
/** Glyphs are measured at 100 dots per inch, where points are 1/72 inch. */
const EM = Math.round((UNITS_PER_SIZE * 100) / 72);
const PIXEL = 64;
/** A glyph of more parts than this is damaged. */
const MAX_PARTS = 500;

/** One piece of an outline: where it goes, and the points that bend it on its way. */
export interface Segment {
  bends: Vector2[];
  end: Vector2;
}
/** Each outline starts where its last piece ends. Some fonts have outlines of a single point, which count for the size of a glyph. */
export type GlyphOutline = Segment[][];

export interface FontNames {
  families: string[];
  styles: string[];
}

/** The box around the points of a glyph. */
export interface GlyphBounds {
  min: Vector2;
  max: Vector2;
}

export class Font {
  readonly unitsPerEm: number;
  readonly glyphCount: number;
  private readonly file: DataView;
  private readonly tables = new Map<string, DataView>();
  /** 16 bits after the point, like the sizes that outlines are scaled with. */
  private readonly outlineScale: number;
  private readonly hasLongOffsets: boolean;
  private readonly metricCount: number;
  private readonly outlines = new Map<number, GlyphOutline>();
  private partCount = 0;
  private readonly bounds = new Map<number, GlyphBounds>();
  private characters?: CharacterMap;
  private cff?: CffOutlines;
  private pairs?: Map<number, number>;

  /** Throws if this is not a font with outlines. */
  constructor(bytes: Uint8Array) {
    this.file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const isCollection = this.file.getUint32(0) === 0x74746366; // ttcf
    const start = isCollection ? this.file.getUint32(12) : 0;
    const version = this.file.getUint32(start);
    if (![0x00010000, 0x4f54544f, 0x74727565].includes(version)) throw new Error('Not a font'); // 1.0, OTTO, true
    const count = this.file.getUint16(start + 4);
    for (let i = 0; i < count; i++) {
      const entry = start + 12 + i * 16;
      const tag = readTag(this.file, entry);
      const offset = this.file.getUint32(entry + 8);
      const length = Math.min(this.file.getUint32(entry + 12), this.file.byteLength - offset);
      if (length > 0) this.tables.set(tag, new DataView(bytes.buffer, bytes.byteOffset + offset, length));
    }
    const head = this.need('head');
    this.unitsPerEm = head.getUint16(18);
    if (!this.unitsPerEm) throw new Error('Not a font');
    this.hasLongOffsets = head.getInt16(50) !== 0;
    this.glyphCount = this.need('maxp').getUint16(4);
    this.metricCount = Math.max(1, Math.min(this.need('hhea').getUint16(34), this.need('hmtx').byteLength >> 2));
    this.need('cmap');
    const isTrueType = this.tables.has('glyf');
    if (!isTrueType) this.need('CFF ');
    // Fonts can ask for a whole number of pixels.
    const wantsPixels = isTrueType && (head.getUint16(16) & 8) !== 0;
    const size = wantsPixels ? Math.round(EM / PIXEL) * PIXEL : EM;
    this.outlineScale = Math.round((size * 65536) / this.unitsPerEm);
  }

  table(tag: string): DataView | undefined {
    return this.tables.get(tag);
  }

  private need(tag: string): DataView {
    const table = this.tables.get(tag);
    if (!table) throw new Error(`The font has no table ${tag}`);
    return table;
  }

  /** A length from the font, in the units of text. */
  scale(length: number): number {
    return roundAway((length * EM) / this.unitsPerEm);
  }

  // ---- Characters

  /** The glyph for a character, or 0 if the font does not have it. */
  glyphOf(code: number): number {
    this.characters ??= readCharacters(this.need('cmap'));
    const glyph = this.characters.find(code);
    return glyph < this.glyphCount ? glyph : 0;
  }

  /** The glyph for a character followed by a variation selector, if the font has one of its own. */
  glyphOfVariation(code: number, selector: number): number | undefined {
    this.characters ??= readCharacters(this.need('cmap'));
    return this.characters.findVariation(code, selector);
  }

  // ---- Sizes

  /** How far the next glyph is, in units of the font. */
  advance(glyph: number): number {
    return this.need('hmtx').getUint16(Math.min(glyph, this.metricCount - 1) * 4);
  }

  private sideBearing(glyph: number): number {
    const table = this.need('hmtx');
    const offset = glyph < this.metricCount ? glyph * 4 + 2 : this.metricCount * 4 + (glyph - this.metricCount) * 2;
    return offset + 2 <= table.byteLength ? table.getInt16(offset) : 0;
  }

  /** How far the next glyph below is, and the top of a line, in units of the font. */
  get height(): { ascender: number; descender: number } {
    const os2 = this.tables.get('OS/2');
    if (os2 && os2.byteLength >= 72) return { ascender: os2.getInt16(68), descender: os2.getInt16(70) };
    const hhea = this.need('hhea');
    return { ascender: hhea.getInt16(4), descender: hhea.getInt16(6) };
  }

  /** Where a glyph hangs from in text from top to bottom, seen from the start of its baseline. */
  hangingPoint(glyph: number): Vector2 {
    const [left, bottom, , top] = this.box(glyph) ?? [0, 0, 0, 0];
    // Outlines of the newer kind (CFF) hang from their own corner, others are in the middle of the line.
    if (!this.tables.has('glyf')) return [this.scale(left), this.scale(top)];
    const { ascender, descender } = this.height;
    return [Math.trunc(this.scale(this.advance(glyph)) / 2), this.scale(top + Math.trunc((ascender - descender - (top - bottom)) / 2))];
  }

  /** The box around the points of a glyph, in units of the font: left, bottom, right, top. */
  box(glyph: number): [number, number, number, number] | undefined {
    const bounds = this.boundsOf(glyph);
    return bounds && ([...bounds.min, ...bounds.max].map((value) => roundAway((value * 65536) / this.outlineScale)) as [number, number, number, number]);
  }

  /** From the table `kern`, in units of the font. */
  kerning(first: number, second: number): number {
    this.pairs ??= readKerning(this.tables.get('kern'));
    return this.pairs.get(first * 65536 + second) ?? 0;
  }

  // ---- Outlines

  outline(glyph: number): GlyphOutline {
    let outline = this.outlines.get(glyph);
    if (!outline) {
      try {
        outline = this.readOutline(glyph);
      } catch {
        outline = []; // damaged
      }
      this.outlines.set(glyph, outline);
    }
    return outline;
  }

  private readOutline(glyph: number): GlyphOutline {
    const cff = this.tables.get('CFF ');
    if (cff) {
      this.cff ??= new CffOutlines(cff);
      const scale = ([x, y]: Vector2): Vector2 => [this.scaleOutline(x), this.scaleOutline(y)];
      return this.cff.read(glyph).map((outline) => outline.map(({ bends, end }) => ({ bends: bends.map(scale), end: scale(end) })));
    }
    this.partCount = 0;
    const { points, left } = this.readPoints(glyph, 0);
    const shift = this.scaleOutline(left - this.sideBearing(glyph));
    return points.flatMap((contour) => {
      const segments = connect(contour.map(({ x, y, isOn }) => ({ x: x - shift, y, isOn })));
      return segments.length ? [segments] : [];
    });
  }

  private scaleOutline(length: number): number {
    return roundAway((length * this.outlineScale) / 65536);
  }

  /** The points of a TrueType glyph, in units of text. */
  private readPoints(glyph: number, depth: number): { points: Contour[]; left: number } {
    const data = this.glyphData(glyph);
    if (!data || data.byteLength < 10 || depth > 8) return { points: [], left: 0 };
    if (++this.partCount > MAX_PARTS) throw new RangeError('Too many parts');
    const count = data.getInt16(0);
    const left = data.getInt16(2);
    return { points: count < 0 ? this.readComposite(data, depth) : this.readSimple(data, count), left };
  }

  private glyphData(glyph: number): DataView | undefined {
    const [glyf, loca] = [this.need('glyf'), this.need('loca')];
    const at = (i: number) => (this.hasLongOffsets ? loca.getUint32(i * 4) : loca.getUint16(i * 2) * 2);
    const [start, end] = [at(glyph), at(glyph + 1)];
    if (end <= start || start >= glyf.byteLength) return undefined;
    return new DataView(glyf.buffer, glyf.byteOffset + start, Math.min(end, glyf.byteLength) - start);
  }

  private readSimple(data: DataView, count: number): Contour[] {
    const ends = Array.from({ length: count }, (_, i) => data.getUint16(10 + i * 2));
    const total = count ? ends[count - 1]! + 1 : 0;
    let at = 10 + count * 2;
    at += 2 + data.getUint16(at); // instructions
    const flags: number[] = [];
    while (flags.length < total) {
      const flag = data.getUint8(at++);
      const repeats = flag & 8 ? data.getUint8(at++) : 0;
      for (let i = 0; i <= repeats; i++) flags.push(flag);
    }
    const readAxis = (isShort: number, isSame: number): number[] => {
      let value = 0;
      return flags.slice(0, total).map((flag) => {
        if (flag & isShort) value += flag & isSame ? data.getUint8(at++) : -data.getUint8(at++);
        else if (!(flag & isSame)) value += data.getInt16((at += 2) - 2);
        return value;
      });
    };
    const xs = readAxis(2, 16);
    const ys = readAxis(4, 32);
    let first = 0;
    return ends.map((end) => {
      if (end >= total) throw new RangeError('Wrong number of points');
      const contour: Contour = [];
      for (let i = first; i <= end; i++) contour.push({ x: this.scaleOutline(xs[i]!), y: this.scaleOutline(ys[i]!), isOn: (flags[i]! & 1) !== 0 });
      first = end + 1;
      return contour;
    });
  }

  /** A glyph made of others, such as letters with accents. */
  private readComposite(data: DataView, depth: number): Contour[] {
    const contours: Contour[] = [];
    let at = 10;
    let flags: number;
    do {
      flags = data.getUint16(at);
      const glyph = data.getUint16(at + 2);
      at += 4;
      const isWide = (flags & 1) !== 0;
      const isOffset = (flags & 2) !== 0;
      const read = (i: number) => {
        if (isOffset) return isWide ? data.getInt16(at + i * 2) : data.getInt8(at + i);
        return isWide ? data.getUint16(at + i * 2) : data.getUint8(at + i);
      };
      const [first, second] = [read(0), read(1)];
      at += isWide ? 4 : 2;
      const fraction = () => data.getInt16((at += 2) - 2) / 16384;
      let [xx, yx, xy, yy] = [1, 0, 0, 1];
      if (flags & 8) xx = yy = fraction();
      else if (flags & 0x40) [xx, yy] = [fraction(), fraction()];
      else if (flags & 0x80) [xx, yx, xy, yy] = [fraction(), fraction(), fraction(), fraction()];
      let part = this.readPoints(glyph, depth + 1).points;
      if (flags & 0xc8) {
        part = part.map((contour) =>
          contour.map(({ x, y, isOn }) => ({ x: roundAway(x * xx + y * xy), y: roundAway(x * yx + y * yy), isOn })),
        );
      }
      let [dx, dy] = [0, 0];
      if (isOffset) {
        // The offset can be meant to be scaled along with the part.
        const isScaled = (flags & 0xc8) !== 0 && (flags & 0x1800) === 0x0800;
        const [sx, sy] = isScaled ? [Math.hypot(xx, xy), Math.hypot(yy, yx)] : [1, 1];
        [dx, dy] = [this.scaleOutline(first * sx), this.scaleOutline(second * sy)];
      } else {
        // Two points that are to come together.
        const [anchor, own] = [contours.flat()[first], part.flat()[second]];
        if (anchor && own) [dx, dy] = [anchor.x - own.x, anchor.y - own.y];
      }
      contours.push(...part.map((contour) => contour.map(({ x, y, isOn }) => ({ x: x + dx, y: y + dy, isOn }))));
    } while (flags & 0x20);
    return contours;
  }

  /** The box around all points of an outline, including those that bend it. Undefined for a glyph without one, like a space. */
  boundsOf(glyph: number): GlyphBounds | undefined {
    let bounds = this.bounds.get(glyph);
    if (bounds) return bounds;
    const outline = this.outline(glyph);
    if (!outline.length) return undefined;
    bounds = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
    const { min, max } = bounds;
    const add = ([x, y]: Vector2) => {
      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
    };
    for (const segments of outline) {
      for (const { bends, end } of segments) {
        bends.forEach(add);
        add(end);
      }
    }
    this.bounds.set(glyph, bounds);
    return bounds;
  }
}

interface Point {
  x: number;
  y: number;
  /** On the outline. The others bend it. */
  isOn: boolean;
}
type Contour = Point[];

const roundAway = (value: number): number => Math.sign(value) * Math.floor(Math.abs(value) + 0.5);

/** Makes curves from the points of a TrueType outline. Between two points that bend it, there is one on it in the middle. */
function connect(contour: Contour): Segment[] {
  const middle = (a: Point, b: Point): Point => ({ x: Math.trunc((a.x + b.x) / 2), y: Math.trunc((a.y + b.y) / 2), isOn: true });
  const count = contour.length;
  if (!count) return [];
  // Start at a point that is on the outline.
  const last = contour[count - 1]!;
  let points: Contour;
  if (contour[0]!.isOn) points = [...contour.slice(1), contour[0]!];
  else if (last.isOn) points = contour;
  else points = [...contour, middle(last, contour[0]!)];
  const segments: Segment[] = [];
  let bend: Point | undefined;
  const finish = (end: Point) => {
    segments.push({ bends: bend ? [[bend.x, bend.y]] : [], end: [end.x, end.y] });
    bend = undefined;
  };
  for (const point of points) {
    if (point.isOn) finish(point);
    else {
      if (bend) finish(middle(bend, point));
      bend = point;
    }
  }
  return segments;
}

export const readTag = (data: DataView, at: number): string =>
  String.fromCharCode(data.getUint8(at), data.getUint8(at + 1), data.getUint8(at + 2), data.getUint8(at + 3));

// ---- Names

/** Only reads the names, which is enough to find a font. */
export function readNames(font: Font): FontNames {
  const table = font.table('name');
  if (!table) return { families: [], styles: [] };
  // Names of their own come before those that are made up for programs that know only four styles.
  const lists: Record<number, string[]> = { 21: [], 16: [], 1: [], 22: [], 17: [], 2: [] };
  const count = table.getUint16(2);
  const texts = table.getUint16(4);
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    if (at + 12 > table.byteLength) break;
    const list = lists[table.getUint16(at + 6)];
    if (!list) continue;
    const platform = table.getUint16(at);
    const start = texts + table.getUint16(at + 10);
    const end = Math.min(start + table.getUint16(at + 8), table.byteLength);
    let text = '';
    if (platform === 1) for (let j = start; j < end; j++) text += String.fromCharCode(table.getUint8(j));
    else for (let j = start; j + 1 < end; j += 2) text += String.fromCharCode(table.getUint16(j));
    if (text && !list.includes(text)) list.push(text);
  }
  const join = (...ids: number[]) => [...new Set(ids.flatMap((id) => lists[id]!))];
  return { families: join(21, 16, 1), styles: join(22, 17, 2) };
}

/** The older kind of kerning: pairs of glyphs. */
function readKerning(table: DataView | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!table) return pairs;
  try {
    const isApple = table.getUint16(0) === 1;
    const count = isApple ? table.getUint32(4) : table.getUint16(2);
    let at = isApple ? 8 : 4;
    for (let i = 0; i < count; i++) {
      const length = isApple ? table.getUint32(at) : table.getUint16(at + 2);
      const coverage = table.getUint16(at + 4);
      const header = isApple ? 8 : 6;
      const format = isApple ? coverage & 0xff : coverage >> 8;
      const isUsed = isApple ? (coverage & 0xe000) === 0 : (coverage & 7) === 1;
      if (isUsed && format === 0) {
        const size = table.getUint16(at + header);
        for (let pair = 0, place = at + header + 8; pair < size && place + 6 <= table.byteLength; pair++, place += 6) {
          const key = table.getUint32(place);
          pairs.set(key, (pairs.get(key) ?? 0) + table.getInt16(place + 4));
        }
      }
      at += length;
    }
  } catch {
    // Damaged: what was read so far.
  }
  return pairs;
}

// ---- Which character has which glyph

interface CharacterMap {
  find(code: number): number;
  findVariation(code: number, selector: number): number | undefined;
}

function readCharacters(table: DataView): CharacterMap {
  const count = Math.min(table.getUint16(2), (table.byteLength - 4) >> 3);
  let best: { find: (code: number) => number; isSymbol: boolean; rank: number } | undefined;
  let variations: DataView | undefined;
  for (let i = 0; i < count; i++) {
    const at = 4 + i * 8;
    const [platform, encoding] = [table.getUint16(at), table.getUint16(at + 2)];
    const offset = table.getUint32(at + 4);
    if (offset >= table.byteLength) continue;
    const data = new DataView(table.buffer, table.byteOffset + offset, table.byteLength - offset);
    const format = data.byteLength >= 20 ? data.getUint16(0) : -1; // every format has as much
    if (format === 14) {
      variations = data;
      continue;
    }
    const isSymbol = platform === 3 && encoding === 0;
    const isWhole = (platform === 3 && encoding === 10) || (platform === 0 && (encoding === 4 || encoding === 6));
    const isUnicode = platform === 0 || (platform === 3 && encoding === 1);
    const rank = isWhole ? 4 : isUnicode ? 3 : isSymbol ? 2 : 1;
    const find = READERS[format]?.(data) as ((code: number) => number) | undefined;
    if (find && rank > (best?.rank ?? 0)) best = { find, isSymbol, rank };
  }
  const safely = (find: (code: number) => number) => (code: number) => {
    try {
      return find(code);
    } catch {
      return 0; // damaged
    }
  };
  const find = safely(best?.find ?? (() => 0));
  return {
    // Symbol fonts have their characters in a place of their own.
    find: best?.isSymbol ? (code) => find(code) || (code <= 0xff ? find(0xf000 + code) : 0) : find,
    findVariation: (code, selector) => variations && findVariation(variations, code, selector, find),
  };
}

const READERS: Record<number, (data: DataView) => (code: number) => number> = {
  0: (data) => (code) => (code < 256 ? data.getUint8(6 + code) : 0),
  4: (data) => {
    const size = data.getUint16(6); // twice the number of ranges
    const [ends, starts] = [14, 16 + size];
    return (code) => {
      if (code > 0xffff) return 0;
      const range = findFirst(size / 2, (i) => data.getUint16(ends + i * 2) >= code);
      if (range >= size / 2) return 0;
      const start = data.getUint16(starts + range * 2);
      if (code < start) return 0;
      const delta = data.getUint16(starts + size + range * 2);
      const at = starts + size * 2 + range * 2;
      const offset = data.getUint16(at);
      if (!offset) return (code + delta) & 0xffff;
      const place = at + offset + (code - start) * 2;
      if (place + 2 > data.byteLength) return 0;
      const glyph = data.getUint16(place);
      return glyph && (glyph + delta) & 0xffff;
    };
  },
  6: (data) => {
    const [first, count] = [data.getUint16(6), data.getUint16(8)];
    return (code) => (code >= first && code < first + count ? data.getUint16(10 + (code - first) * 2) : 0);
  },
  10: (data) => {
    const [first, count] = [data.getUint32(12), data.getUint32(16)];
    return (code) => (code >= first && code < first + count ? data.getUint16(20 + (code - first) * 2) : 0);
  },
  12: (data) => inGroups(data, (glyph, distance) => glyph + distance),
  13: (data) => inGroups(data, (glyph) => glyph),
};

function inGroups(data: DataView, pick: (glyph: number, distance: number) => number): (code: number) => number {
  const count = data.getUint32(12);
  return (code) => {
    const group = findFirst(count, (i) => data.getUint32(20 + i * 12) >= code);
    if (group >= count) return 0;
    const start = data.getUint32(16 + group * 12);
    return code < start ? 0 : pick(data.getUint32(24 + group * 12), code - start);
  };
}

/** The first of a sorted row for which this holds, or its length. */
export function findFirst(count: number, holds: (i: number) => boolean): number {
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

function findVariation(data: DataView, code: number, selector: number, find: (code: number) => number): number | undefined {
  const uint24 = (at: number) => (data.getUint16(at) << 8) | data.getUint8(at + 2);
  const count = data.getUint32(6);
  const record = findFirst(count, (i) => uint24(10 + i * 11) >= selector);
  if (record >= count || uint24(10 + record * 11) !== selector) return undefined;
  const [usual, own] = [data.getUint32(13 + record * 11), data.getUint32(17 + record * 11)];
  if (usual) {
    const ranges = data.getUint32(usual);
    const range = findFirst(ranges, (i) => uint24(usual + 4 + i * 4) + data.getUint8(usual + 7 + i * 4) >= code);
    if (range < ranges && uint24(usual + 4 + range * 4) <= code) return find(code) || undefined;
  }
  if (own) {
    const codes = data.getUint32(own);
    const place = findFirst(codes, (i) => uint24(own + 4 + i * 5) >= code);
    if (place < codes && uint24(own + 4 + place * 5) === code) return data.getUint16(own + 7 + place * 5);
  }
  return undefined;
}
