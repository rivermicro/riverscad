// The tables of OpenType fonts that replace glyphs (GSUB) and move them (GPOS), by rules that each font brings.
// https://learn.microsoft.com/typography/opentype/spec/chapter2

import { findFirst, type Font, readTag } from './font.ts';

/** A glyph on its way to its place. */
export interface Glyph {
  id: number;
  /** The character that it is from, or the first of them. */
  code: number;
  isMark: boolean;
  isLigature: boolean;
  /** Kinds of marks, which rules can be about. */
  markKind: number;
  /** Nothing to be seen, such as a joiner. Rules look past it. */
  isHidden: boolean;
  /** For glyphs that only some features are for, such as those of letters at the end of a word. */
  features?: Set<string>;
  /** Ligatures have a number, and marks on them know it and which part of the ligature they are on, from 1. */
  ligature: number;
  part: number;
  partCount: number;
  /** The same for glyphs that one was split into. */
  sequence?: number;
  /** For spaces that the font does not have, in the units of text. */
  width?: number;
  advance: [number, number];
  offset: [number, number];
  /** What a mark is placed on, or the letter that a letter is joined to. */
  anchor?: Glyph;
  isJoined?: boolean;
}

/** A rule to apply, and to which glyphs. */
export interface Step {
  lookup: number;
  /** Empty if it is for all glyphs. */
  features: string[];
  /** Which one of several alternatives. */
  choice: number;
  /** Whether a zero-width non-joiner keeps glyphs from forming ligatures, and the joiner does not get in the way. */
  knowsJoiners: boolean;
}

interface Lookup {
  type: number;
  flags: number;
  markSet?: number;
  subtables: number[];
}

const MAX_DEPTH = 6;

/** What a context needs to know of a glyph: its number, its class, or whether it is in a list. */
type Match = (glyph: Glyph, value: number) => boolean;

export class FeatureTable {
  private readonly data: DataView;
  private readonly font: Font;
  private readonly isPositioning: boolean;
  private readonly lookups = new Map<number, Lookup>();
  private readonly lookupList: number;
  private readonly lookupCount: number;
  // The state while applying
  private glyphs: Glyph[] = [];
  private isBackward = false;
  private step!: Step;
  private lookup!: Lookup;
  private nextLigature = 1;
  private work = 0;

  constructor(font: Font, tag: 'GSUB' | 'GPOS') {
    this.font = font;
    this.data = font.table(tag)!;
    this.isPositioning = tag === 'GPOS';
    this.lookupList = this.u16(8);
    this.lookupCount = this.lookupList ? this.u16(this.lookupList) : 0;
  }

  private u16(at: number): number {
    return this.data.getUint16(at);
  }

  // ---- Which features there are

  /** The features for a script and language, each with its lookups. */
  featuresFor(scripts: string[], languages: string[]): Map<string, number[]> & { required?: number[] } {
    const result: Map<string, number[]> & { required?: number[] } = new Map();
    const [scriptList, featureList] = [this.u16(4), this.u16(6)];
    if (!scriptList || !featureList) return result;
    const find = (list: number, tags: string[]): number | undefined => {
      const count = this.u16(list);
      for (const tag of tags) for (let i = 0; i < count; i++) if (readTag(this.data, list + 2 + i * 6) === tag) return this.u16(list + 6 + i * 6);
      return undefined;
    };
    const script = find(scriptList, [...scripts, 'DFLT', 'dflt', 'latn']);
    if (script === undefined) return result;
    const own = find(scriptList + script + 2, languages);
    const usual = this.u16(scriptList + script);
    if (own === undefined && !usual) return result;
    const language = scriptList + script + (own ?? usual);
    const readFeature = (index: number): [string, number[]] => {
      const at = featureList + 2 + index * 6;
      const table = featureList + this.u16(at + 4);
      return [readTag(this.data, at), Array.from({ length: this.u16(table + 2) }, (_, i) => this.u16(table + 4 + i * 2))];
    };
    const required = this.u16(language + 2);
    if (required !== 0xffff) result.required = readFeature(required)[1];
    for (let i = 0; i < this.u16(language + 4); i++) {
      const [tag, lookups] = readFeature(this.u16(language + 6 + i * 2));
      if (!result.has(tag)) result.set(tag, lookups);
    }
    return result;
  }

  hasScript(tag: string): boolean {
    const list = this.u16(4);
    return list > 0 && Array.from({ length: this.u16(list) }, (_, i) => readTag(this.data, list + 2 + i * 6)).includes(tag);
  }

  private readLookup(index: number): Lookup | undefined {
    let lookup = this.lookups.get(index);
    if (lookup || index >= this.lookupCount) return lookup;
    const at = this.lookupList + this.u16(this.lookupList + 2 + index * 2);
    const count = this.u16(at + 4);
    const flags = this.u16(at + 2);
    lookup = { type: this.u16(at), flags, subtables: Array.from({ length: count }, (_, i) => at + this.u16(at + 6 + i * 2)) };
    if (flags & 0x10) lookup.markSet = this.u16(at + 6 + count * 2);
    if (lookup.type === (this.isPositioning ? 9 : 7)) {
      // Only says where the subtables really are.
      lookup.type = count ? this.u16(lookup.subtables[0]! + 2) : 0;
      lookup.subtables = lookup.subtables.map((table) => table + this.data.getUint32(table + 4));
    }
    this.lookups.set(index, lookup);
    return lookup;
  }

  // ---- Lists and classes of glyphs

  /** The place of a glyph in a list, or -1. */
  private find(list: number, glyph: number): number {
    const count = this.u16(list + 2);
    if (this.u16(list) === 1) {
      const place = findFirst(count, (i) => this.u16(list + 4 + i * 2) >= glyph);
      return place < count && this.u16(list + 4 + place * 2) === glyph ? place : -1;
    }
    const range = findFirst(count, (i) => this.u16(list + 6 + i * 6) >= glyph);
    if (range >= count) return -1;
    const first = this.u16(list + 4 + range * 6);
    return first <= glyph ? this.u16(list + 8 + range * 6) + glyph - first : -1;
  }

  private classOf(classes: number, glyph: number): number {
    return readClass(this.data, classes, glyph);
  }

  // ---- Applying

  /** Changes the glyphs, which are in the order of the text. */
  apply(glyphs: Glyph[], steps: Step[], isBackward: boolean): void {
    this.glyphs = glyphs;
    this.isBackward = isBackward;
    this.work = 0;
    for (const step of steps) {
      this.step = step;
      try {
        const lookup = this.readLookup(step.lookup);
        if (!lookup) continue;
        if (!this.isPositioning && lookup.type === 8) {
          for (let i = glyphs.length - 1; i >= 0; i--) if (this.isFor(glyphs[i]!) && this.isSeen(glyphs[i]!, lookup)) this.applyAt(lookup, i, 0);
          continue;
        }
        for (let i = 0; i < glyphs.length; ) {
          const next = this.isFor(glyphs[i]!) && this.isSeen(glyphs[i]!, lookup) ? this.applyAt(lookup, i, 0) : -1;
          i = next > i ? next : i + 1;
        }
      } catch (err) {
        if (!(err instanceof RangeError)) throw err; // this rule is damaged
      }
    }
  }

  private isFor(glyph: Glyph): boolean {
    const { features } = this.step;
    return !features.length || features.some((feature) => glyph.features?.has(feature));
  }

  /** Whether a lookup takes notice of this kind of glyph. */
  private isSeen(glyph: Glyph, { flags, markSet }: Lookup): boolean {
    if (!(flags & 0xff1e)) return true;
    if (!glyph.isMark) return !(flags & (glyph.isLigature ? 4 : 2));
    if (flags & 8) return false;
    if (markSet !== undefined) return isInMarkSet(this.font, markSet, glyph.id);
    return !(flags & 0xff00) || flags >> 8 === glyph.markKind;
  }

  /**
   * The next glyph in some direction that is to be looked at, or -1. Passes over what the lookup
   * does not see. Hidden characters are only looked at if the font has a rule for just them.
   */
  private seek(from: number, direction: 1 | -1, isContext: boolean, matches?: (glyph: Glyph) => boolean): number {
    for (let i = from + direction; i >= 0 && i < this.glyphs.length; i += direction) {
      const glyph = this.glyphs[i]!;
      if (!this.isSeen(glyph, this.lookup)) continue;
      const isMatch = (isContext || this.isFor(glyph)) && (!matches || matches(glyph));
      if (glyph.isHidden && this.isPassed(glyph, isContext) && (!matches || !isMatch)) continue;
      return isMatch ? i : -1;
    }
    return -1;
  }

  private isPassed({ code }: Glyph, isContext: boolean): boolean {
    if (code === 0x200c) return this.isPositioning || (isContext && this.step.knowsJoiners);
    if (code === 0x200d) return isContext || this.step.knowsJoiners;
    return true;
  }

  /** Returns where to go on, or -1 if no rule fits. */
  private applyAt(lookup: Lookup, index: number, depth: number): number {
    if (depth > MAX_DEPTH || ++this.work > 200000) return -1;
    const outer = this.lookup;
    this.lookup = lookup;
    try {
      for (const table of lookup.subtables) {
        const next = this.isPositioning ? this.position(lookup.type, table, index, depth) : this.substitute(lookup.type, table, index, depth);
        if (next >= 0) return next;
      }
      return -1;
    } finally {
      this.lookup = outer;
    }
  }

  // ---- Replacing

  private replace(glyph: Glyph, id: number): void {
    glyph.id = id;
    setKind(this.font, glyph);
  }

  private substitute(type: number, table: number, index: number, depth: number): number {
    if (type === 5) return this.applyContext(table, index, depth);
    if (type === 6) return this.applyChain(table, index, depth);
    const glyph = this.glyphs[index]!;
    const place = this.find(table + this.u16(table + 2), glyph.id);
    if (place < 0) return -1;
    switch (type) {
      case 1:
        if (this.u16(table) === 1) this.replace(glyph, (glyph.id + this.u16(table + 4)) & 0xffff);
        else if (place < this.u16(table + 4)) this.replace(glyph, this.u16(table + 6 + place * 2));
        else return -1;
        return index + 1;
      case 2: {
        const list = table + this.u16(table + 6 + place * 2);
        const ids = Array.from({ length: this.u16(list) }, (_, i) => this.u16(list + 2 + i * 2));
        const isLigature = glyph.isLigature;
        const sequence = ids.length > 1 ? this.nextLigature++ : undefined;
        const copies = ids.map((id, i): Glyph => {
          const copy: Glyph = { ...glyph, id, sequence, advance: [0, 0], offset: [0, 0] };
          setKind(this.font, copy);
          // Each is a part of its own, for marks that follow.
          if (ids.length > 1 && !isLigature) copy.part = i;
          return copy;
        });
        if (copies.length === 1) this.replace(glyph, ids[0]!);
        else this.glyphs.splice(index, 1, ...copies);
        return index + copies.length;
      }
      case 3: {
        const set = table + this.u16(table + 6 + place * 2);
        const choice = this.step.choice;
        if (choice < 1 || choice > this.u16(set)) return -1;
        this.replace(glyph, this.u16(set + choice * 2));
        return index + 1;
      }
      case 4:
        return this.joinLigature(table + this.u16(table + 6 + place * 2), index);
      case 8:
        return this.replaceBackward(table, index, place);
      default:
        return -1;
    }
  }

  private joinLigature(set: number, index: number): number {
    for (let i = 0; i < this.u16(set); i++) {
      const ligature = set + this.u16(set + 2 + i * 2);
      const count = this.u16(ligature + 2);
      const places = [index];
      while (places.length < count) {
        const wanted = this.u16(ligature + 4 + (places.length - 1) * 2);
        const next = this.seek(places[places.length - 1]!, 1, false, (glyph) => glyph.id === wanted);
        if (next < 0 || !this.belongTogether(this.glyphs[index]!, this.glyphs[next]!)) break;
        places.push(next);
      }
      if (places.length < count) continue;
      if (count === 1) {
        this.replace(this.glyphs[index]!, this.u16(ligature));
        return index + 1;
      }
      this.join(places, this.u16(ligature));
      return index + 1 + places[count - 1]! - index - (count - 1);
    }
    return -1;
  }

  /** Marks only become one if they are on the same part of the same ligature. */
  private belongTogether(first: Glyph, other: Glyph): boolean {
    if (first.ligature && first.part) return first.ligature === other.ligature && first.part === other.part;
    return !(other.ligature && other.part) || other.ligature === first.ligature;
  }

  private join(places: number[], id: number): void {
    const parts = places.map((place) => this.glyphs[place]!);
    const first = parts[0]!;
    const areMarks = parts.every((glyph) => glyph.isMark);
    const isOnBase = !first.isMark && parts.slice(1).every((glyph) => glyph.isMark);
    if (!areMarks && !isOnBase) {
      // Marks in between and behind stay with the part of the ligature that they were on.
      const ligature = this.nextLigature++;
      const count = (glyph: Glyph) => (glyph.isLigature ? glyph.partCount : 1);
      let before = 0;
      let last = first;
      let lastLigature = first.ligature;
      const moveMark = (mark: Glyph) => {
        const part = mark.ligature && mark.ligature === lastLigature && mark.part ? mark.part : count(last);
        mark.part = before + Math.min(part, count(last));
        mark.ligature = ligature;
      };
      let at = places[0]! + 1;
      for (const place of places.slice(1)) {
        for (; at < place; at++) if (this.glyphs[at]!.isMark) moveMark(this.glyphs[at]!);
        at++;
        before += count(last);
        last = this.glyphs[place]!;
        lastLigature = last.ligature;
      }
      for (; lastLigature && at < this.glyphs.length; at++) {
        const mark = this.glyphs[at]!;
        if (!mark.isMark || mark.ligature !== lastLigature || !mark.part) break;
        moveMark(mark);
      }
      first.partCount = before + count(last);
      first.ligature = ligature;
      first.part = 0;
    }
    this.replace(first, id);
    if (!areMarks && !isOnBase) first.isLigature = true;
    for (const place of places.slice(1).reverse()) this.glyphs.splice(place, 1);
  }

  private replaceBackward(table: number, index: number, place: number): number {
    const before = this.u16(table + 4);
    const after = this.u16(table + 6 + before * 2);
    const inList: Match = (glyph, list) => this.find(table + list, glyph.id) >= 0;
    if (!this.matchRow(index, -1, before, table + 6, true, inList) || !this.matchRow(index, 1, after, table + 8 + before * 2, true, inList)) return -1;
    const ids = table + 8 + (before + after) * 2;
    if (place >= this.u16(ids)) return -1;
    this.replace(this.glyphs[index]!, this.u16(ids + 2 + place * 2));
    return index + 1;
  }

  // ---- Rules that depend on what is around

  /** The places of glyphs that match a row of values, one by one in some direction. */
  private matchRow(from: number, direction: 1 | -1, count: number, values: number, isContext: boolean, match: Match): number[] | undefined {
    const places: number[] = [];
    let at = from;
    for (let i = 0; i < count; i++) {
      const value = this.u16(values + i * 2);
      at = this.seek(at, direction, isContext, (glyph) => match(glyph, value));
      if (at < 0) return undefined;
      places.push(at);
    }
    return places;
  }

  private readonly isGlyph: Match = (glyph, id) => glyph.id === id;
  private readonly inClass =
    (classes: number): Match =>
    (glyph, value) =>
      this.classOf(classes, glyph.id) === value;

  private applyContext(table: number, index: number, depth: number): number {
    const format = this.u16(table);
    const { id } = this.glyphs[index]!;
    if (format === 3) {
      const count = this.u16(table + 2);
      const inList: Match = (glyph, list) => this.find(table + list, glyph.id) >= 0;
      if (!count || !inList(this.glyphs[index]!, this.u16(table + 6))) return -1;
      const input = this.matchRow(index, 1, count - 1, table + 8, false, inList);
      return input ? this.applyNested([index, ...input], table + 6 + count * 2, this.u16(table + 4), depth) : -1;
    }
    const place = this.find(table + this.u16(table + 2), id);
    if (place < 0) return -1;
    const classes = format === 2 ? table + this.u16(table + 4) : 0;
    const row = format === 2 ? this.classOf(classes, id) : place;
    const sets = table + (format === 2 ? 6 : 4);
    if (row >= this.u16(sets)) return -1;
    const set = this.u16(sets + 2 + row * 2);
    if (!set) return -1;
    const match = format === 2 ? this.inClass(classes) : this.isGlyph;
    for (let i = 0; i < this.u16(table + set); i++) {
      const rule = table + set + this.u16(table + set + 2 + i * 2);
      const count = this.u16(rule);
      if (!count) continue;
      const input = this.matchRow(index, 1, count - 1, rule + 4, false, match);
      if (input) return this.applyNested([index, ...input], rule + 2 + count * 2, this.u16(rule + 2), depth);
    }
    return -1;
  }

  private applyChain(table: number, index: number, depth: number): number {
    const format = this.u16(table);
    const { id } = this.glyphs[index]!;
    if (format === 3) {
      const inList: Match = (glyph, list) => this.find(table + list, glyph.id) >= 0;
      return this.applyChainRule(table + 2, index, depth, true, [inList, inList, inList]);
    }
    const place = this.find(table + this.u16(table + 2), id);
    if (place < 0) return -1;
    const classes = format === 2 ? [4, 6, 8].map((at) => table + this.u16(table + at)) : [];
    const row = format === 2 ? this.classOf(classes[1]!, id) : place;
    const sets = table + (format === 2 ? 10 : 4);
    if (row >= this.u16(sets)) return -1;
    const set = this.u16(sets + 2 + row * 2);
    if (!set) return -1;
    const matches = format === 2 ? classes.map(this.inClass) : [this.isGlyph, this.isGlyph, this.isGlyph];
    for (let i = 0; i < this.u16(table + set); i++) {
      const next = this.applyChainRule(table + set + this.u16(table + set + 2 + i * 2), index, depth, false, matches as [Match, Match, Match]);
      if (next >= 0) return next;
    }
    return -1;
  }

  /** The glyphs before, the glyphs themselves and those after. The first one itself is only given `withFirst`. */
  private applyChainRule(rule: number, index: number, depth: number, withFirst: boolean, matches: [Match, Match, Match]): number {
    const before = this.u16(rule);
    const input = rule + 2 + before * 2;
    const count = this.u16(input);
    if (!count) return -1;
    if (withFirst && !matches[1](this.glyphs[index]!, this.u16(input + 2))) return -1;
    const after = input + 2 + (count - (withFirst ? 0 : 1)) * 2;
    const places = this.matchRow(index, 1, count - 1, input + (withFirst ? 4 : 2), false, matches[1]);
    if (!places) return -1;
    places.unshift(index);
    if (!this.matchRow(index, -1, before, rule + 2, true, matches[0])) return -1;
    const afterCount = this.u16(after);
    if (!this.matchRow(places[count - 1]!, 1, afterCount, after + 2, true, matches[2])) return -1;
    const records = after + 2 + afterCount * 2;
    return this.applyNested(places, records + 2, this.u16(records), depth);
  }

  /** Applies other lookups to some of the glyphs that a rule is about. */
  private applyNested(places: number[], records: number, count: number, depth: number): number {
    let members = places.map((place) => this.glyphs[place]!);
    // Glyphs can go, and come.
    let rest = this.glyphs.length - 1 - places[places.length - 1]!;
    for (let i = 0; i < count; i++) {
      const member = members[this.u16(records + i * 4)];
      const lookup = this.readLookup(this.u16(records + 2 + i * 4));
      const at = member ? this.glyphs.indexOf(member) : -1;
      if (!lookup || at < 0 || !this.isSeen(member!, lookup)) continue;
      const length = this.glyphs.length;
      if (this.applyAt(lookup, at, depth + 1) < 0) continue;
      const added = this.glyphs.length - length;
      if (!added) continue;
      const fresh = added > 0 ? this.glyphs.slice(at, at + added + 1) : [];
      members = members.flatMap((glyph) => (fresh.length && glyph === member ? fresh : this.glyphs.includes(glyph) ? [glyph] : []));
      rest = Math.min(rest, this.glyphs.length);
    }
    return Math.max(this.glyphs.length - rest, places[0]! + (this.isPositioning ? 1 : 0));
  }

  // ---- Moving

  /** Adds to where a glyph is and how far the next one is, by values of which the format says which there are. */
  private adjust(glyph: Glyph, format: number, values: number): boolean {
    let at = values;
    const next = (bit: number) => (format & bit ? this.font.scale(this.data.getInt16((at += 2) - 2)) : 0);
    const [x, y, width, height] = [next(1), next(2), next(4), next(8)];
    glyph.offset[0] += x;
    glyph.offset[1] += y;
    if (this.isVertical) glyph.advance[1] -= height;
    else glyph.advance[0] += width;
    return format !== 0;
  }

  /** From top to bottom. */
  isVertical = false;

  private position(type: number, table: number, index: number, depth: number): number {
    if (type === 7) return this.applyContext(table, index, depth);
    if (type === 8) return this.applyChain(table, index, depth);
    const glyph = this.glyphs[index]!;
    const place = this.find(table + this.u16(table + 2), glyph.id);
    if (place < 0) return -1;
    switch (type) {
      case 1: {
        const format = this.u16(table + 4);
        if (this.u16(table) === 1) this.adjust(glyph, format, table + 6);
        else if (place < this.u16(table + 6)) this.adjust(glyph, format, table + 8 + place * sizeOfValues(format));
        else return -1;
        return index + 1;
      }
      case 2:
        return this.positionPair(table, index, place);
      case 3:
        return this.joinCursive(table, index, place);
      case 4:
      case 5:
      case 6:
        return this.placeMark(type, table, index, place);
      default:
        return -1;
    }
  }

  private positionPair(table: number, index: number, place: number): number {
    const next = this.seek(index, 1, false);
    if (next < 0) return -1;
    const [first, second] = [this.glyphs[index]!, this.glyphs[next]!];
    const [formatA, formatB] = [this.u16(table + 4), this.u16(table + 6)];
    const [sizeA, sizeB] = [sizeOfValues(formatA), sizeOfValues(formatB)];
    let values: number;
    if (this.u16(table) === 1) {
      const set = table + this.u16(table + 10 + place * 2);
      const size = 2 + sizeA + sizeB;
      const count = this.u16(set);
      const pair = findFirst(count, (i) => this.u16(set + 2 + i * size) >= second.id);
      if (pair >= count || this.u16(set + 2 + pair * size) !== second.id) return -1;
      values = set + 4 + pair * size;
    } else {
      const [classA, classB] = [this.classOf(table + this.u16(table + 8), first.id), this.classOf(table + this.u16(table + 10), second.id)];
      const [countA, countB] = [this.u16(table + 12), this.u16(table + 14)];
      if (classA >= countA || classB >= countB) return -1;
      values = table + 16 + (classA * countB + classB) * (sizeA + sizeB);
    }
    this.adjust(first, formatA, values);
    this.adjust(second, formatB, values + sizeA);
    return formatB ? next + 1 : next;
  }

  private readAnchor(at: number): [number, number] {
    return [this.font.scale(this.data.getInt16(at + 2)), this.font.scale(this.data.getInt16(at + 4))];
  }

  /** Lets a letter end where the next one begins. */
  private joinCursive(table: number, index: number, place: number): number {
    const entry = this.u16(table + 6 + place * 4);
    if (!entry) return -1;
    const previous = this.seek(index, -1, false);
    if (previous < 0) return -1;
    const [glyph, before] = [this.glyphs[index]!, this.glyphs[previous]!];
    const placeBefore = this.find(table + this.u16(table + 2), before.id);
    const exit = placeBefore < 0 ? 0 : this.u16(table + 8 + placeBefore * 4);
    if (!exit) return -1;
    const [exitX, exitY] = this.readAnchor(table + exit);
    const [entryX, entryY] = this.readAnchor(table + entry);
    if (this.isVertical) {
      before.advance[1] = exitY + before.offset[1];
      const distance = entryY + glyph.offset[1];
      glyph.advance[1] -= distance;
      glyph.offset[1] -= distance;
    } else if (this.isBackward) {
      const distance = exitX + before.offset[0];
      before.advance[0] -= distance;
      before.offset[0] -= distance;
      glyph.advance[0] = entryX + glyph.offset[0];
    } else {
      before.advance[0] = exitX + before.offset[0];
      const distance = entryX + glyph.offset[0];
      glyph.advance[0] -= distance;
      glyph.offset[0] -= distance;
    }
    // The flag says that the last letter of a word is on the line, and the others follow it.
    const isLastFixed = (this.lookup.flags & 1) !== 0;
    const [follower, leader] = isLastFixed ? [before, glyph] : [glyph, before];
    const cross = this.isVertical ? 0 : 1;
    const shift = isLastFixed ? [entryX - exitX, entryY - exitY] : [exitX - entryX, exitY - entryY];
    // What was joined the other way round must turn.
    if (leader.isJoined && leader.anchor === follower) leader.anchor = undefined;
    follower.anchor = leader;
    follower.isJoined = true;
    follower.offset[cross] = shift[cross]!;
    return index + 1;
  }

  /** Puts a mark on a letter (4), a ligature (5) or another mark (6). */
  private placeMark(type: number, table: number, index: number, place: number): number {
    const mark = this.glyphs[index]!;
    const target = type === 6 ? this.findMarkBelow(index) : this.findBase(index, type);
    if (target < 0) return -1;
    const base = this.glyphs[target]!;
    const row = this.find(table + this.u16(table + 4), base.id);
    if (row < 0) return -1;
    const classCount = this.u16(table + 6);
    const marks = table + this.u16(table + 8);
    if (place >= this.u16(marks)) return -1;
    const markClass = this.u16(marks + 2 + place * 4);
    const own = this.readAnchor(marks + this.u16(marks + 4 + place * 4));
    let anchors = table + this.u16(table + 10);
    if (row >= this.u16(anchors)) return -1;
    let line = row;
    if (type === 5) {
      anchors += this.u16(anchors + 2 + row * 2);
      const count = this.u16(anchors);
      if (!count) return -1;
      const isOnPart = mark.part > 0 && base.ligature > 0 && mark.ligature === base.ligature;
      line = (isOnPart ? Math.min(count, mark.part) : count) - 1;
    }
    const anchor = this.u16(anchors + 2 + (line * classCount + markClass) * 2);
    if (!anchor) return -1;
    const [x, y] = this.readAnchor(anchors + anchor);
    mark.offset = [x - own[0], y - own[1]];
    mark.anchor = base;
    mark.isJoined = false;
    return index + 1;
  }

  private findBase(index: number, type: number): number {
    for (let i = index - 1; i >= 0; i--) {
      const glyph = this.glyphs[i]!;
      if (glyph.isMark || (glyph.isHidden && this.isPassed(glyph, false))) continue;
      // Of a letter that was split, it is the first part.
      if (type === 4 && glyph.sequence && glyph.part && this.glyphs[i - 1]?.sequence === glyph.sequence) continue;
      return i;
    }
    return -1;
  }

  private findMarkBelow(index: number): number {
    const mark = this.glyphs[index]!;
    for (let i = index - 1; i >= 0; i--) {
      const other = this.glyphs[i]!;
      // Which marks are seen is what the lookup says, except that letters always end the search.
      if (other.isMark && !this.isSeen(other, this.lookup)) continue;
      if (other.isHidden && this.isPassed(other, false)) continue;
      if (!other.isMark) return -1;
      if (mark.ligature === other.ligature) return !mark.ligature || mark.part === other.part ? i : -1;
      // A mark that is a ligature itself can be on any part.
      return (mark.ligature && !mark.part) || (other.ligature && !other.part) ? i : -1;
    }
    return -1;
  }
}

/** Each bit stands for a value of two bytes. */
function sizeOfValues(format: number): number {
  let count = 0;
  for (let bits = format & 0xff; bits; bits >>= 1) count += bits & 1;
  return count * 2;
}

function readClass(data: DataView, classes: number, glyph: number): number {
  if (data.getUint16(classes) === 1) {
    const place = glyph - data.getUint16(classes + 2);
    return place >= 0 && place < data.getUint16(classes + 4) ? data.getUint16(classes + 6 + place * 2) : 0;
  }
  const count = data.getUint16(classes + 2);
  const range = findFirst(count, (i) => data.getUint16(classes + 6 + i * 6) >= glyph);
  return range < count && data.getUint16(classes + 4 + range * 6) <= glyph ? data.getUint16(classes + 8 + range * 6) : 0;
}

// ---- Kinds of glyphs, from the table GDEF

function hasKinds(font: Font): boolean {
  const table = font.table('GDEF');
  return !!table && table.byteLength >= 12 && table.getUint16(4) !== 0;
}

/** Looks up what kind a glyph is. If the font does not say, it stays what its character is. */
export function setKind(font: Font, glyph: Glyph): void {
  const table = font.table('GDEF');
  if (!table || !hasKinds(font)) return;
  try {
    const kind = readClass(table, table.getUint16(4), glyph.id);
    glyph.isMark = kind === 3;
    glyph.isLigature = kind === 2;
    const markKinds = table.getUint16(10);
    glyph.markKind = glyph.isMark && markKinds ? readClass(table, markKinds, glyph.id) : 0;
  } catch {
    glyph.isMark = glyph.isLigature = false;
  }
}

function isInMarkSet(font: Font, index: number, glyph: number): boolean {
  const table = font.table('GDEF');
  const sets = table && table.byteLength >= 14 && table.getUint32(0) >= 0x00010002 ? table.getUint16(12) : 0;
  if (!table || !sets || index >= table.getUint16(sets + 2)) return false;
  const list = sets + table.getUint32(sets + 4 + index * 4);
  const count = table.getUint16(list + 2);
  const isRanges = table.getUint16(list) === 2;
  const size = isRanges ? 6 : 2;
  const place = findFirst(count, (i) => table.getUint16(list + 4 + i * size + (isRanges ? 2 : 0)) >= glyph);
  return place < count && table.getUint16(list + 4 + place * size) <= glyph;
}
