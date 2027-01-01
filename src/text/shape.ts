// Turns characters into glyphs with their places: which glyph each character has, which of them
// melt together or change their form, and how they are moved for kerning, accents and joined letters.

import type { Font } from './font';
import { FeatureTable, type Glyph, setKind, type Step } from './features.ts';
import { isRightToLeft, languageTags, scriptTags } from './tags.ts';
import { isAccent, generalClass, isHidden, isMark, joiningOf, markClass, mirrorOf } from './unicode.ts';

export type Direction = 'ltr' | 'rtl' | 'ttb' | 'btt';

export interface FeatureSetting {
  tag: string;
  value: number;
}

export interface ShapeOptions {
  direction: Direction;
  /** Four letters, such as `Arab`. */
  script?: string;
  language: string;
  /** Features to turn on or off. */
  features: FeatureSetting[];
}

/** Scripts whose letters have other forms at the start, in the middle and at the end of a word. */
const JOINING = new Set(['Arab', 'Syrc', 'Mong', 'Nkoo', 'Phag', 'Mand', 'Mani', 'Phlp', 'Adlm', 'Rohg', 'Sogd']);

const ALWAYS_ON = ['abvm', 'blwm', 'ccmp', 'locl', 'mark', 'mkmk', 'rlig'];
const ON_IN_LINES = ['calt', 'clig', 'curs', 'dist', 'kern', 'liga', 'rclt'];

/** The glyphs of a text from left to right, or from top to bottom. */
export function shape(font: Font, text: string, options: ShapeOptions): Glyph[] {
  let codes = Array.from(text, (character) => character.codePointAt(0)!);
  let { direction } = options;
  const isVertical = direction === 'ttb' || direction === 'btt';
  const natural = isVertical ? 'ttb' : isRightToLeft(options.script) && !(direction === 'ltr' && isNumber(codes)) ? 'rtl' : 'ltr';
  if (natural !== direction) {
    // Against the nature of the script: the same as the text spelled backward.
    codes = splitClusters(codes).reverse().flat();
    direction = natural;
  }
  const isBackward = direction === 'rtl';
  if (options.direction === 'rtl' || options.direction === 'btt') {
    codes = codes.map((code) => {
      const mirror = mirrorOf(code);
      return mirror !== code && font.glyphOf(mirror) ? mirror : code;
    });
  }
  const plan = makePlan(font, options, isVertical, isBackward);
  const glyphs = toGlyphs(font, codes, isVertical, plan.joins && options.script === 'Arab');
  if (plan.joins) chooseForms(glyphs);
  markFractions(glyphs);
  for (const stage of plan.stages) plan.replacing?.apply(glyphs, stage, isBackward);
  place(font, glyphs, plan, isVertical, isBackward);
  return isBackward ? glyphs.reverse() : glyphs;
}

/** Digits without letters. */
function isNumber(codes: number[]): boolean {
  const text = String.fromCodePoint(...codes);
  return /\p{Nd}/u.test(text) && !/\p{L}/u.test(text);
}

// ---- From characters to glyphs

/** Characters with the marks that belong to them. */
function splitClusters(codes: number[]): number[][] {
  const clusters: number[][] = [];
  for (const code of codes) {
    if (clusters.length && (isMark(code) || code === 0x200d)) clusters[clusters.length - 1]!.push(code);
    else clusters.push([code]);
  }
  return clusters;
}

const isVariationSelector = (code: number) => (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef);

function toGlyphs(font: Font, codes: number[], isVertical: boolean, isArabic: boolean): Glyph[] {
  const glyphs: Glyph[] = [];
  const add = (code: number, id: number) => {
    const isMarkCode = isAccent(code);
    const glyph: Glyph = { id, code, isMark: isMarkCode, isLigature: false, markKind: 0, isHidden: isHidden(code), ligature: 0, part: 0, partCount: 1, advance: [0, 0], offset: [0, 0] }; // prettier-ignore
    setKind(font, glyph);
    glyphs.push(glyph);
  };
  for (const cluster of splitClusters(codes)) {
    // A variant is either there or not.
    const hasVariant = cluster.some(isVariationSelector);
    const fitted = cluster.length === 1 ? fitCharacter(font, cluster[0]!) : compose(font, cluster, hasVariant, isArabic);
    fitted.forEach((code, i) => {
      if (isVariationSelector(code) && i > 0) {
        const own = font.glyphOfVariation(fitted[i - 1]!, code);
        if (own !== undefined) {
          glyphs[glyphs.length - 1]!.id = own;
          setKind(font, glyphs[glyphs.length - 1]!);
          return;
        }
      }
      const id = font.glyphOf(code);
      const width = id || hasVariant ? undefined : spaceWidth(font, code, isVertical);
      add(code, width === undefined ? id : font.glyphOf(0x20));
      if (width !== undefined) glyphs[glyphs.length - 1]!.width = width;
    });
  }
  return glyphs;
}

/** Parts of the text size that spaces take, for fonts without them. */
const SPACES: Record<number, number> = { 0x2000: 1 / 2, 0x2001: 1, 0x2002: 1 / 2, 0x2003: 1, 0x2004: 1 / 3, 0x2005: 1 / 4, 0x2006: 1 / 6, 0x2009: 1 / 5, 0x200a: 1 / 16, 0x205f: 4 / 18, 0x3000: 1 }; // prettier-ignore

/** In the units of text. Undefined if this is not a space, or the font has not even the usual one. */
function spaceWidth(font: Font, code: number, isVertical: boolean): number | undefined {
  const space = font.glyphOf(0x20);
  if (!space) return undefined;
  const part = SPACES[code];
  if (part) return Math.round(font.scale(font.unitsPerEm) * part);
  const widthOf = (characters: string) => {
    if (isVertical) return lineHeight(font);
    const like = Array.from(characters, (character) => font.glyphOf(character.charCodeAt(0))).find((glyph) => glyph);
    return font.scale(font.advance(like ?? space));
  };
  if (code === 0x2007) return widthOf('0123456789');
  if (code === 0x2008) return widthOf('.,');
  if (code === 0x202f) return Math.trunc(widthOf(' ') / 2);
  return undefined;
}

const REPLACEMENTS: Record<number, number> = { 0x2011: 0x2010, 0xa0: 0x20 };

/** A character that the font does not have may be made of others that it has. */
function fitCharacter(font: Font, code: number): number[] {
  if (font.glyphOf(code)) return [code];
  const parts = split(code);
  if (parts.length > 1 && parts.every((part) => font.glyphOf(part))) return parts;
  const [first, ...rest] = parts;
  if (parts.length > 2) {
    const whole = String.fromCodePoint(...parts.slice(0, -1)).normalize('NFC');
    const shorter = Array.from(whole, (character) => character.codePointAt(0)!);
    if ([...shorter, parts[parts.length - 1]!].every((part) => font.glyphOf(part))) return [...shorter, parts[parts.length - 1]!];
  }
  if (!rest.length && first !== code && font.glyphOf(first!)) return [first!];
  const other = REPLACEMENTS[code];
  return other && font.glyphOf(other) ? [other] : [code];
}

const split = (code: number): number[] => Array.from(String.fromCodePoint(code).normalize('NFD'), (character) => character.codePointAt(0)!);

/** Marks that go before others, by Unicode's Technical Report 53 about Arabic. */
const FIRST_MARKS = new Set([0x654, 0x655, 0x658, 0x6dc, 0x6e3, 0x6e7, 0x6e8, 0x8ca, 0x8cb, 0x8cd, 0x8ce, 0x8cf, 0x8d3, 0x8f3]);

/** Puts marks in order, splits letters unless they are to stay whole, and uses whole letters with accents where the font has them. */
function compose(font: Font, cluster: number[], isWhole: boolean, isArabic: boolean): number[] {
  const parts = isWhole ? cluster.slice() : cluster.flatMap((code) => {
    const pieces = split(code);
    return pieces.every((piece) => font.glyphOf(piece)) ? pieces : fitCharacter(font, code);
  });
  const marks = parts.map((code) => ({ code, order: markClass(code) }));
  for (let start = 0; start < marks.length; start++) {
    if (!marks[start]!.order) continue;
    let end = start;
    while (end < marks.length && marks[end]!.order) end++;
    const sorted = marks.slice(start, end).sort((a, b) => a.order - b.order);
    if (isArabic) for (const level of [230, 220]) putFirst(sorted, level);
    marks.splice(start, end - start, ...sorted);
    start = end;
  }
  const result = [marks[0]!];
  let base = 0;
  for (const mark of marks.slice(1)) {
    const last = result[result.length - 1]!;
    const isBlocked = result.length - 1 > base && (!last.order || last.order >= mark.order);
    if (!isBlocked) {
      const whole = Array.from(String.fromCodePoint(result[base]!.code, mark.code).normalize('NFC'), (character) => character.codePointAt(0)!);
      if (whole.length === 1 && font.glyphOf(whole[0]!)) {
        result[base]!.code = whole[0]!;
        continue;
      }
    }
    result.push(mark);
    if (!mark.order) base = result.length - 1;
  }
  return result.map(({ code }) => code);
}

/** Brings forward the marks that go before others, if they are the first of their class. */
function putFirst(marks: { code: number; order: number }[], level: number): void {
  const from = marks.findIndex(({ order }) => order === level);
  if (from < 0) return;
  let count = 0;
  while (marks[from + count]?.order === level && FIRST_MARKS.has(marks[from + count]!.code)) count++;
  const first = marks.splice(from, count);
  for (const mark of first) mark.order = level === 230 ? 26 : 25;
  marks.unshift(...first);
}

// ---- Which features to apply

interface Plan {
  replacing?: FeatureTable;
  moving?: FeatureTable;
  stages: Step[][];
  moves: Step[];
  /** Whether letters have joined forms. */
  joins: boolean;
  hasKerning: boolean;
  hasMarks: boolean;
}

const FORMS = ['isol', 'fina', 'fin2', 'fin3', 'medi', 'med2', 'init'];
/** Only for letters in certain places. */
const PARTIAL = new Set([...FORMS, 'frac', 'numr', 'dnom']);

/** Fonts keep their plans, as texts in a model mostly have the same settings. */
const plans = new WeakMap<Font, Map<string, Plan>>();

function makePlan(font: Font, options: ShapeOptions, isVertical: boolean, isBackward: boolean): Plan {
  const key = JSON.stringify([options.script, options.language, options.features, isVertical, isBackward]);
  let known = plans.get(font);
  if (!known) plans.set(font, (known = new Map()));
  let plan = known.get(key);
  if (!plan) known.set(key, (plan = createPlan(font, options, isVertical, isBackward)));
  return plan;
}

function createPlan(font: Font, { script, language, features }: ShapeOptions, isVertical: boolean, isBackward: boolean): Plan {
  const values = new Map<string, number>();
  for (const tag of [...ALWAYS_ON, ...(isVertical ? ['vert'] : ON_IN_LINES), 'rvrn']) values.set(tag, 1);
  for (const tag of ['frac', 'numr', 'dnom']) values.set(tag, 1);
  if (!isVertical) for (const tag of isBackward ? ['rtla', 'rtlm'] : ['ltra', 'ltrm']) values.set(tag, 1);
  const joins = !isVertical && !!script && JOINING.has(script);
  if (joins) for (const tag of [...FORMS, 'mset', 'stch']) values.set(tag, 1);
  const isAsked = new Set<string>();
  for (const { tag, value } of features) {
    values.set(tag, value);
    isAsked.add(tag);
  }
  const open = (tag: 'GSUB' | 'GPOS') => {
    try {
      const table = font.table(tag) && new FeatureTable(font, tag);
      return table ? { table, found: table.featuresFor(scriptTags(script), languageTags(language)) } : undefined;
    } catch {
      return undefined; // damaged
    }
  };
  const makeSteps = (found: ReturnType<FeatureTable['featuresFor']>, tags: string[], withRequired: boolean): Step[] => {
    const steps = new Map<number, Step>();
    const add = (lookup: number, step: Omit<Step, 'lookup'>) => {
      const other = steps.get(lookup);
      if (!other) steps.set(lookup, { lookup, ...step });
      else if (!step.features.length) other.features = [];
      else if (other.features.length) other.features.push(...step.features);
    };
    if (withRequired) for (const lookup of found.required ?? []) add(lookup, { features: [], choice: 1, knowsJoiners: true });
    for (const tag of tags) {
      const choice = values.get(tag);
      if (!choice) continue;
      const isPartial = PARTIAL.has(tag) && !isAsked.has(tag);
      const knowsJoiners = !['abvm', 'blwm', 'mark', 'mkmk'].includes(tag) && (!joins || !['ccmp', 'locl', 'rlig', 'calt', ...FORMS].includes(tag));
      for (const lookup of found.get(tag) ?? []) add(lookup, { features: isPartial ? [tag] : [], choice, knowsJoiners });
    }
    return [...steps.values()].sort((a, b) => a.lookup - b.lookup);
  };
  const replacing = open('GSUB');
  const positions = open('GPOS');
  // For Hebrew, fonts either say how to place the points, or are left alone.
  const moving = script === 'Hebr' && !positions?.table.hasScript('hebr') ? undefined : positions;
  const all = [...values.keys()];
  const early = joins ? [['rvrn'], ['stch'], ['ccmp', 'locl', 'rtla', 'rtlm'], ...FORMS.map((form) => [form]), ['rlig'], ['calt']] : [['rvrn']];
  const isEarly = new Set(early.flat());
  const stages = [...early, all.filter((tag) => !isEarly.has(tag))];
  return {
    replacing: replacing?.table,
    moving: moving?.table,
    stages: replacing ? stages.map((tags, i) => makeSteps(replacing.found, tags, i === 0)).filter((stage) => stage.length) : [],
    moves: moving ? makeSteps(moving.found, all, true) : [],
    joins,
    hasKerning: !!moving?.found.has(isVertical ? 'vkrn' : 'kern'),
    hasMarks: !!moving?.found.has('mark'),
  };
}

/** Which form each letter of a joined script has, from its neighbours. */
function chooseForms(glyphs: Glyph[]): void {
  const letters = glyphs.map((glyph) => ({ glyph, joining: joiningOf(glyph.code) })).filter(({ joining }) => joining !== 'T');
  const joinsNext = (joining?: string) => joining === 'D' || joining === 'L' || joining === 'C';
  const joinsPrevious = (joining?: string) => joining === 'D' || joining === 'R' || joining === 'C';
  letters.forEach(({ glyph, joining }, i) => {
    if (joining === 'U' || joining === 'C') {
      if (joining === 'C' || !/\p{L}/u.test(String.fromCodePoint(glyph.code))) return;
    }
    const before = joinsPrevious(joining) && joinsNext(letters[i - 1]?.joining);
    const after = joinsNext(joining) && joinsPrevious(letters[i + 1]?.joining);
    glyph.features = new Set([before ? (after ? 'medi' : 'fina') : after ? 'init' : 'isol']);
  });
}

/** Digits on both sides of a fraction slash. */
function markFractions(glyphs: Glyph[]): void {
  const isDigit = (glyph?: Glyph) => !!glyph && /\p{Nd}/u.test(String.fromCodePoint(glyph.code));
  const add = (glyph: Glyph, ...tags: string[]) => (glyph.features = new Set([...(glyph.features ?? []), ...tags]));
  glyphs.forEach((glyph, i) => {
    if (glyph.code !== 0x2044) return;
    let [start, end] = [i, i + 1];
    while (isDigit(glyphs[start - 1])) start--;
    while (isDigit(glyphs[end])) end++;
    if (start === i || end === i + 1) return;
    for (let at = start; at < end; at++) add(glyphs[at]!, 'frac', ...(at === i ? [] : at < i ? ['numr'] : ['dnom']));
  });
}

// ---- Places

const lineHeight = (font: Font): number => font.scale(font.height.ascender - font.height.descender);

function place(font: Font, glyphs: Glyph[], plan: Plan, isVertical: boolean, isBackward: boolean): void {
  for (const glyph of glyphs) {
    const width = glyph.width ?? font.scale(font.advance(glyph.id));
    glyph.advance = isVertical ? [0, -(glyph.width ?? lineHeight(font))] : [width, 0];
    if (isVertical) {
      const [x, y] = font.hangingPoint(glyph.id);
      glyph.offset = [-(glyph.width === undefined ? x : Math.trunc(width / 2)), -y];
    }
  }
  if (plan.moving) {
    plan.moving.isVertical = isVertical;
    plan.moving.apply(glyphs, plan.moves, isBackward);
  }
  if (!isVertical && !plan.hasKerning) kern(font, glyphs, isBackward);
  const isBare = !plan.moving;
  for (const glyph of glyphs) {
    if (glyph.isMark) {
      hangBack(glyph, isBare && !isBackward);
    }
    if (!glyph.isHidden) continue;
    glyph.advance = [0, 0];
    glyph.offset = [0, 0];
  }
  if (isBare) stackMarks(font, glyphs, isBackward);
  followAnchors(glyphs, isBackward);
}

/** Lets a mark take no space. Fonts that say nothing about marks have them made for the place behind their letter. */
function hangBack(glyph: Glyph, isBehind: boolean): void {
  if (isBehind) glyph.offset = [glyph.offset[0] - glyph.advance[0], glyph.offset[1] - glyph.advance[1]];
  glyph.advance = [0, 0];
}

/** Places marks and joined letters from where their anchors are. */
function followAnchors(glyphs: Glyph[], isBackward: boolean): void {
  const places = new Map(glyphs.map((glyph, i) => [glyph, i]));
  const done = new Set<Glyph>();
  const follow = (glyph: Glyph) => {
    if (done.has(glyph)) return;
    done.add(glyph);
    const { anchor } = glyph;
    if (!anchor) return;
    follow(anchor);
    if (glyph.isJoined) {
      glyph.offset[1] += anchor.offset[1];
      return;
    }
    glyph.offset[0] += anchor.offset[0];
    glyph.offset[1] += anchor.offset[1];
    const [from, to] = [places.get(anchor)!, places.get(glyph)!];
    for (let i = from; i <= to; i++) {
      const [x, y] = glyphs[i]!.advance;
      if (isBackward ? i > from : i < to) {
        glyph.offset[0] += isBackward ? x : -x;
        glyph.offset[1] += isBackward ? y : -y;
      }
    }
  };
  glyphs.forEach(follow);
}

/** Where a mark goes that the font has no rule for: beside, above or below, and whether it touches. By combining class. */
const MARK_PLACES: Record<number, { x: 'left' | 'center' | 'right' | 'behind'; y: -1 | 0 | 1; isAttached?: boolean }> = {
  1: { x: 'center', y: 0 },
  200: { x: 'left', y: -1, isAttached: true },
  202: { x: 'center', y: -1, isAttached: true },
  214: { x: 'center', y: 1, isAttached: true },
  216: { x: 'right', y: 1, isAttached: true },
  218: { x: 'left', y: -1 },
  220: { x: 'center', y: -1 },
  222: { x: 'right', y: -1 },
  228: { x: 'left', y: 1 },
  230: { x: 'center', y: 1 },
  232: { x: 'right', y: 1 },
  233: { x: 'behind', y: -1 },
  234: { x: 'behind', y: 1 },
  240: { x: 'center', y: 0 },
};

/** Puts marks above and below the letters before them, for fonts without rules for it. */
function stackMarks(font: Font, glyphs: Glyph[], isBackward: boolean): void {
  const gap = Math.trunc(font.scale(font.unitsPerEm) / 16);
  let base: Glyph | undefined;
  let width = 0;
  let [floor, ceiling] = [0, 0]; // of the letter
  let [bottom, top] = [0, 0]; // with the marks so far
  let lastClass = 0;
  for (const glyph of glyphs) {
    const box = font.box(glyph.id)?.map((value) => font.scale(value));
    if (!isAccent(glyph.code)) {
      base = glyph.isHidden ? undefined : glyph;
      width = font.scale(font.advance(glyph.id));
      [floor, ceiling] = box ? [box[1]!, box[3]!] : [0, 0];
      lastClass = 0;
      continue;
    }
    if (base) hangBack(glyph, !isBackward);
    const markClass = generalClass(glyph.code);
    // Only marks for the same place go on top of each other.
    if (markClass !== lastClass) [bottom, top] = [floor, ceiling];
    lastClass = markClass;
    const place = MARK_PLACES[markClass];
    if (!base || !place || !box) continue;
    const [left = 0, low = 0, right = 0, high = 0] = box;
    const half = (left + right) / 2;
    const x = { left: -left, center: width / 2 - half, right: width - right, behind: (isBackward ? 0 : width) - half }[place.x];
    let y = 0;
    if (place.y) {
      const distance = place.isAttached ? 0 : gap;
      y = place.y > 0 ? top + distance - low : bottom - distance - high;
      // Marks that are further out than they need to be stay there, or come half of the way down.
      if (y * place.y < 0) y = place.y < 0 ? 0 : Math.trunc(y / 2);
      if (place.y > 0) top = high + y;
      else bottom = low + y;
    }
    glyph.offset = [Math.floor(x), y];
    glyph.anchor = base;
  }
}

/** Kerning from the older table `kern`, for fonts that do not have it in GPOS. */
function kern(font: Font, glyphs: Glyph[], isBackward: boolean): void {
  const letters = glyphs.filter((glyph) => !glyph.isMark && !glyph.isHidden);
  // The pairs are for what is seen from left to right.
  if (isBackward) letters.reverse();
  for (let i = 0; i + 1 < letters.length; i++) {
    const [first, second] = [letters[i]!, letters[i + 1]!];
    const distance = font.scale(font.kerning(first.id, second.id));
    if (!distance) continue;
    const half = distance >> 1;
    first.advance[0] += half;
    second.advance[0] += distance - half;
    second.offset[0] += distance - half;
  }
}
