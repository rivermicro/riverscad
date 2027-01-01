// Outlines in the Compact Font Format, which OpenType fonts (.otf) can have instead of TrueType's.
// Adobe's Technical Notes 5176 (the format) and 5177 (Type 2 charstrings, the little programs that draw a glyph).

import type { Vector2 } from '../lang/tree';
import type { GlyphOutline, Segment } from './font';

type Dictionary = Map<number, number[]>;
interface Private {
  subroutines: DataView[];
}

export class CffOutlines {
  private readonly glyphs: DataView[];
  private readonly global: DataView[];
  private readonly privates: Private[];
  /** Which of the privates a glyph uses. */
  private readonly select: (glyph: number) => number;
  private readonly data: DataView;

  constructor(data: DataView) {
    this.data = data;
    const names = this.readIndex(data.getUint8(2));
    const tops = this.readIndex(names.end);
    const texts = this.readIndex(tops.end);
    this.global = this.readIndex(texts.end).items;
    const top = readDictionary(tops.items[0]!);
    const offset = (key: number) => top.get(key)?.[0] ?? 0;
    this.glyphs = this.readIndex(offset(17)).items;
    const fonts = offset(1236);
    this.privates = fonts ? this.readIndex(fonts).items.map((item) => this.readPrivate(readDictionary(item))) : [this.readPrivate(top)];
    const selection = offset(1237);
    this.select = fonts && selection ? readSelection(data, selection) : () => 0;
  }

  private readIndex(start: number): { items: DataView[]; end: number } {
    const count = this.data.getUint16(start);
    if (!count) return { items: [], end: start + 2 };
    const size = this.data.getUint8(start + 2);
    const at = (i: number) => {
      let value = 0;
      for (let j = 0; j < size; j++) value = value * 256 + this.data.getUint8(start + 3 + i * size + j);
      return start + 2 + (count + 1) * size + value;
    };
    const items = Array.from({ length: count }, (_, i) => new DataView(this.data.buffer, this.data.byteOffset + at(i), at(i + 1) - at(i)));
    return { items, end: at(count) };
  }

  private readPrivate(dictionary: Dictionary): Private {
    const [size, offset] = dictionary.get(18) ?? [0, 0];
    if (!size || !offset) return { subroutines: [] };
    const own = readDictionary(new DataView(this.data.buffer, this.data.byteOffset + offset, size));
    const subroutines = own.get(19)?.[0];
    return { subroutines: subroutines ? this.readIndex(offset + subroutines).items : [] };
  }

  /** In units of the font. */
  read(glyph: number): GlyphOutline {
    const program = this.glyphs[glyph];
    if (!program) return [];
    return draw(program, this.global, this.privates[this.select(glyph)]?.subroutines ?? []);
  }
}

function readSelection(data: DataView, start: number): (glyph: number) => number {
  if (data.getUint8(start) === 0) return (glyph) => data.getUint8(start + 1 + glyph);
  const count = data.getUint16(start + 1);
  return (glyph) => {
    for (let i = count - 1; i >= 0; i--) if (data.getUint16(start + 3 + i * 3) <= glyph) return data.getUint8(start + 5 + i * 3);
    return 0;
  };
}

/** Keys of two bytes are 1200 and more. */
function readDictionary(data: DataView): Dictionary {
  const result: Dictionary = new Map();
  let values: number[] = [];
  for (let at = 0; at < data.byteLength; ) {
    const byte = data.getUint8(at++);
    if (byte <= 21) {
      result.set(byte === 12 ? 1200 + data.getUint8(at++) : byte, values);
      values = [];
    } else if (byte === 28) {
      values.push(data.getInt16(at));
      at += 2;
    } else if (byte === 29) {
      values.push(data.getInt32(at));
      at += 4;
    } else if (byte === 30) {
      let text = '';
      for (let isOpen = true; isOpen; ) {
        const pair = data.getUint8(at++);
        for (const digit of [pair >> 4, pair & 15]) {
          if (digit === 15) isOpen = false;
          else if (isOpen) text += ['.', 'E', 'E-', '', '-'][digit - 10] ?? digit;
        }
      }
      values.push(Number(text));
    } else if (byte <= 246) values.push(byte - 139);
    else if (byte <= 250) values.push((byte - 247) * 256 + data.getUint8(at++) + 108);
    else values.push(-(byte - 251) * 256 - data.getUint8(at++) - 108);
  }
  return result;
}

function draw(program: DataView, global: DataView[], local: DataView[]): GlyphOutline {
  const outline: GlyphOutline = [];
  let current: Segment[] | undefined;
  let start: Vector2 = [0, 0];
  let [x, y] = [0, 0];
  let stack: number[] = [];
  const memory: number[] = [];
  let hintCount = 0;
  let isFirst = true;
  let steps = 0;

  const finish = () => {
    if (!current) return;
    const last = current[current.length - 1];
    if (last && (last.end[0] !== start[0] || last.end[1] !== start[1])) current.push({ bends: [], end: start });
    if (current.length > 1) outline.push(current);
    current = undefined;
  };
  const move = (dx: number, dy: number) => {
    finish();
    start = [(x += dx), (y += dy)];
    current = [];
  };
  const line = (dx: number, dy: number) => current?.push({ bends: [], end: [(x += dx), (y += dy)] });
  const curve = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const a: Vector2 = [x + ax, y + ay];
    const b: Vector2 = [a[0] + bx, a[1] + by];
    current?.push({ bends: [a, b], end: [(x = b[0] + cx), (y = b[1] + cy)] });
  };
  /** The first operator can have the width in front of its own values. */
  const dropWidth = (hasWidth: boolean) => {
    if (isFirst && hasWidth) stack.shift();
    isFirst = false;
  };
  const hints = () => {
    dropWidth(stack.length % 2 === 1);
    hintCount += stack.length >> 1;
    stack = [];
  };
  const pop = () => stack.pop() ?? 0;
  const at = (i: number) => stack[i] ?? 0;

  /** Returns true when the glyph is done. */
  const run = (data: DataView, depth: number): boolean => {
    for (let place = 0; place < data.byteLength; ) {
      if (++steps > 1e5) return true;
      const byte = data.getUint8(place++);
      if (byte >= 32 || byte === 28) {
        if (byte === 28) stack.push(data.getInt16((place += 2) - 2));
        else if (byte <= 246) stack.push(byte - 139);
        else if (byte <= 250) stack.push((byte - 247) * 256 + data.getUint8(place++) + 108);
        else if (byte <= 254) stack.push(-(byte - 251) * 256 - data.getUint8(place++) - 108);
        else stack.push(data.getInt32((place += 4) - 4) / 65536);
        continue;
      }
      switch (byte) {
        case 1: // hstem
        case 3: // vstem
        case 18: // hstemhm
        case 23: // vstemhm
          hints();
          continue;
        case 19: // hintmask
        case 20: // cntrmask
          hints();
          place += (hintCount + 7) >> 3;
          continue;
        case 10: // callsubr
        case 29: {
          // callgsubr
          const list = byte === 10 ? local : global;
          const routine = list[pop() + (list.length < 1240 ? 107 : list.length < 33900 ? 1131 : 32768)];
          if (routine && depth < 20 && run(routine, depth + 1)) return true;
          continue;
        }
        case 11: // return
          return false;
        case 14: // endchar
          dropWidth(stack.length === 1 || stack.length === 5);
          finish();
          return true;
        case 21: // rmoveto
          dropWidth(stack.length > 2);
          move(at(0), at(1));
          break;
        case 22: // hmoveto
          dropWidth(stack.length > 1);
          move(at(0), 0);
          break;
        case 4: // vmoveto
          dropWidth(stack.length > 1);
          move(0, at(0));
          break;
        case 5: // rlineto
          for (let i = 0; i + 1 < stack.length; i += 2) line(at(i), at(i + 1));
          break;
        case 6: // hlineto
        case 7: // vlineto
          stack.forEach((value, i) => ((i % 2 === 0) === (byte === 6) ? line(value, 0) : line(0, value)));
          break;
        case 8: // rrcurveto
        case 24: {
          // rcurveline
          let i = 0;
          for (; i + 5 < stack.length; i += 6) curve(at(i), at(i + 1), at(i + 2), at(i + 3), at(i + 4), at(i + 5));
          if (byte === 24) line(at(i), at(i + 1));
          break;
        }
        case 25: {
          // rlinecurve
          let i = 0;
          for (; i + 7 < stack.length; i += 2) line(at(i), at(i + 1));
          curve(at(i), at(i + 1), at(i + 2), at(i + 3), at(i + 4), at(i + 5));
          break;
        }
        case 26: {
          // vvcurveto
          let first = stack.length % 4 === 1 ? stack.shift()! : 0;
          for (let i = 0; i + 3 < stack.length; i += 4, first = 0) curve(first, at(i), at(i + 1), at(i + 2), 0, at(i + 3));
          break;
        }
        case 27: {
          // hhcurveto
          let first = stack.length % 4 === 1 ? stack.shift()! : 0;
          for (let i = 0; i + 3 < stack.length; i += 4, first = 0) curve(at(i), first, at(i + 1), at(i + 2), at(i + 3), 0);
          break;
        }
        case 30: // vhcurveto
        case 31: {
          // hvcurveto
          let isHorizontal = byte === 31;
          for (let i = 0; i + 3 < stack.length; i += 4) {
            const extra = stack.length - i === 5 ? at(i + 4) : 0;
            if (isHorizontal) curve(at(i), 0, at(i + 1), at(i + 2), extra, at(i + 3));
            else curve(0, at(i), at(i + 1), at(i + 2), at(i + 3), extra);
            isHorizontal = !isHorizontal;
          }
          break;
        }
        case 12:
          if (!escape(data.getUint8(place++))) continue;
          break;
        default:
          break;
      }
      stack = [];
    }
    return false;
  };

  /** Flexes and calculations. Returns true if the values are used up. */
  const escape = (operator: number): boolean => {
    switch (operator) {
      case 34: // hflex
        curve(at(0), 0, at(1), at(2), at(3), 0);
        curve(at(4), 0, at(5), -at(2), at(6), 0);
        return true;
      case 35: // flex
        curve(at(0), at(1), at(2), at(3), at(4), at(5));
        curve(at(6), at(7), at(8), at(9), at(10), at(11));
        return true;
      case 36: // hflex1
        curve(at(0), at(1), at(2), at(3), at(4), 0);
        curve(at(5), 0, at(6), at(7), at(8), -(at(1) + at(3) + at(7)));
        return true;
      case 37: {
        // flex1
        const dx = at(0) + at(2) + at(4) + at(6) + at(8);
        const dy = at(1) + at(3) + at(5) + at(7) + at(9);
        const isWide = Math.abs(dx) > Math.abs(dy);
        curve(at(0), at(1), at(2), at(3), at(4), at(5));
        curve(at(6), at(7), at(8), at(9), isWide ? at(10) : -dx, isWide ? -dy : at(10));
        return true;
      }
      default:
        calculate(operator, stack, memory);
        return false;
    }
  };

  run(program, 0);
  finish();
  return outline;
}

function calculate(operator: number, stack: number[], memory: number[]): void {
  const pop = () => stack.pop() ?? 0;
  const two = (combine: (a: number, b: number) => number) => {
    const b = pop();
    stack.push(combine(pop(), b));
  };
  switch (operator) {
    case 3: return two((a, b) => Number(a !== 0 && b !== 0)); // prettier-ignore
    case 4: return two((a, b) => Number(a !== 0 || b !== 0)); // prettier-ignore
    case 5: return void stack.push(Number(pop() === 0)); // prettier-ignore
    case 9: return void stack.push(Math.abs(pop())); // prettier-ignore
    case 10: return two((a, b) => a + b); // prettier-ignore
    case 11: return two((a, b) => a - b); // prettier-ignore
    case 12: return two((a, b) => (b ? a / b : 0)); // prettier-ignore
    case 14: return void stack.push(-pop()); // prettier-ignore
    case 15: return two((a, b) => Number(a === b)); // prettier-ignore
    case 18: return void pop(); // prettier-ignore
    case 20: return two((value, place) => ((memory[place] = value), 0)), void pop(); // prettier-ignore
    case 21: return void stack.push(memory[pop()] ?? 0); // prettier-ignore
    case 22: {
      const [second, first, no, yes] = [pop(), pop(), pop(), pop()];
      return void stack.push(first <= second ? yes : no);
    }
    case 23: return void stack.push(0.5); // random // prettier-ignore
    case 24: return two((a, b) => a * b); // prettier-ignore
    case 26: return void stack.push(Math.sqrt(Math.max(0, pop()))); // prettier-ignore
    case 27: return void stack.push(stack[stack.length - 1] ?? 0); // prettier-ignore
    case 28: return void stack.push(pop(), pop()); // prettier-ignore
    case 29: {
      const place = Math.max(0, pop());
      return void stack.push(stack[stack.length - 1 - place] ?? 0);
    }
    case 30: {
      const turns = pop();
      const count = pop();
      const part = count > 0 ? stack.splice(-count) : [];
      const shift = part.length ? ((-turns % part.length) + part.length) % part.length : 0;
      return void stack.push(...part.slice(shift), ...part.slice(0, shift));
    }
  }
}
