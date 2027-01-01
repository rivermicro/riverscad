// A model's parameters, as OpenSCAD's Customizer finds them: the simple values at the top
// of the main file. Comments around them say what they are for and what they can be.

import type { Parameter, ParameterValue } from '../engine/protocol';
import type { Expression } from './ast';
import type { Unit } from './program';

const DEFAULT_GROUP = 'Parameters';
const HIDDEN_GROUP = 'Hidden';
const MAX_ITEMS = 4;

/** What the comments say about a line. */
interface Line {
  /** The text after `//`. */
  comment?: string;
  /** Whether the line has nothing but that comment, from its start. */
  isCaption: boolean;
  /** The `;` before the comment. */
  ends: number;
}

interface Comments {
  lines: Map<number, Line>;
  /** In the order of the file, by the line that the comment is in. */
  groups: { line: number; name: string }[];
}

export function readParameters({ file, tokens, statements }: Unit): Parameter[] {
  const { lines, groups } = readComments({ file, tokens });
  const brace = tokens.find((token) => token.type === '{');
  const lastLine = brace ? file.position(brace.start).line : Infinity;
  // A variable keeps its first place, but the last value counts.
  const found = new Map<string, Parameter | undefined>();
  for (const statement of statements) {
    if (statement.kind !== 'assignment') continue;
    const { name, value } = statement;
    const { line } = file.position(statement.start);
    const initial = line < lastLine ? readValue(value) : undefined;
    const group = groups.findLast((comment) => comment.line < line)?.name || DEFAULT_GROUP;
    if (initial === undefined || group === HIDDEN_GROUP) {
      found.set(name, undefined);
      continue;
    }
    const before = lines.get(line - 1);
    const caption = before?.isCaption && before.comment ? before.comment : undefined;
    const own = lines.get(line);
    // With several statements in a line, it is not clear which one the comment is about.
    const limits = own?.comment && own.ends <= 1 ? readLimits(own.comment, initial) : {};
    found.set(name, { name, initial, group, ...(caption && { caption }), ...limits });
  }
  return [...found.values()].filter((parameter) => parameter !== undefined);
}

/** Comments are what is between the tokens. */
function readComments({ file, tokens }: Pick<Unit, 'file' | 'tokens'>): Comments {
  const lines = new Map<number, Line>();
  const groups: Comments['groups'] = [];
  let from = 0;
  let ends = 0;
  let endsLine = -1;
  for (const token of tokens) {
    for (const match of file.text.slice(from, token.start).matchAll(/\/\/(.*)|\/\*[^]*?\*\//g)) {
      const [text, comment] = match;
      const { line, column } = file.position(from + match.index);
      if (comment !== undefined) {
        lines.set(line, { comment: comment.trim(), isCaption: column === 0, ends: endsLine === line ? ends : 0 });
      } else if (!text.includes('\n')) {
        // Any such comment ends the group before it.
        const names = Array.from(text.matchAll(/\[([^\]]*)\]/g), ([, name]) => name!.trim());
        groups.push({ line, name: names.filter(Boolean).join('-') });
      }
    }
    if (token.type === ';') {
      const { line } = file.position(token.start);
      ends = endsLine === line ? ends + 1 : 1;
      endsLine = line;
    }
    from = token.end;
  }
  return { lines, groups };
}

/** Only what is written as a value: a number, text, true or false, or up to four numbers. */
function readValue(expression: Expression): ParameterValue | undefined {
  if (expression.kind === 'literal') return expression.value;
  if (expression.kind === 'unary' && expression.operator === '-') {
    const value = readValue(expression.operand);
    return typeof value === 'number' ? -value : undefined;
  }
  if (expression.kind !== 'vector' || !expression.items.length || expression.items.length > MAX_ITEMS) return undefined;
  const items = expression.items.map((item) => (item.kind === 'literal' || item.kind === 'unary' ? readValue(item) : undefined));
  return items.every((item) => typeof item === 'number') ? items : undefined;
}

type Limits = Pick<Parameter, 'min' | 'max' | 'step' | 'maxLength' | 'options'>;

/** A number, or any other text. */
interface Word {
  text: string;
  value: number | string;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const PART = /"((?:[^"\\]|\\.)*)"|([[\],:])|([^\s()"[\],:]+)|[\s()]+/y;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

/**
 * Reads `[max]`, `[min:max]`, `[min:step:max]`, `[value, value:label]`, and, for text, the
 * number of characters. Nothing is known if the comment is anything else.
 */
function readLimits(comment: string, initial: ParameterValue): Limits {
  if (typeof initial === 'boolean') return {};
  const items = splitComment(comment);
  if (!items) return {};
  const [first, ...others] = items.list;
  const numbers = first!.flatMap(({ value }) => (typeof value === 'number' ? value : []));
  const areNumbers = !others.length && numbers.length === first!.length;

  if (!items.isInBrackets) {
    const isLength = areNumbers && numbers.length === 1 && typeof initial === 'string';
    return isLength ? { maxLength: Math.max(0, Math.trunc(numbers[0]!)) } : {};
  }
  if (areNumbers) {
    if (typeof initial === 'string' || numbers.length > 3) return {};
    // The value in the code is always allowed.
    const values = [initial].flat();
    return {
      min: Math.min(numbers.length > 1 ? numbers[0]! : 0, ...values),
      max: Math.max(numbers.at(-1)!, ...values),
      step: numbers.length === 3 ? numbers[1]! : 1,
    };
  }
  if (Array.isArray(initial) || items.list.some((item) => item.length > 2)) return {};
  const options = items.list.map(([word, label]) => ({
    name: (label ?? word!).text,
    value: typeof initial === 'string' ? word!.text : word!.value,
  }));
  if (!options.some(({ value }) => value === initial)) options.unshift({ name: String(initial), value: initial });
  return { options };
}

/** Splits at commas, and those parts at colons. */
function splitComment(comment: string): { list: Word[][]; isInBrackets: boolean } | undefined {
  const parts: (string | Word)[] = [];
  for (PART.lastIndex = 0; PART.lastIndex < comment.length; ) {
    const match = PART.exec(comment);
    if (!match) return undefined; // a quote that is not closed
    const [, quoted, sign, word] = match;
    if (quoted !== undefined) {
      const text = quoted.replace(/\\(.)/g, (_, character: string) => ESCAPES[character] ?? character);
      parts.push({ text, value: text });
    } else if (sign) {
      parts.push(sign);
    } else if (word) {
      const value = NUMBER.test(word) ? Number(word) : word;
      if (value === Infinity || value === -Infinity) return undefined;
      parts.push({ text: word, value });
    }
  }
  const isInBrackets = parts[0] === '[' && parts.at(-1) === ']';
  const list: Word[][] = [[]];
  let words: Word[] = [];
  /** Words in a row are one text, but two numbers are a mistake. */
  const endWord = (): boolean => {
    if (!words.length || (words.length > 1 && words.every(({ value }) => typeof value === 'number'))) return false;
    const text = words.map((word) => word.text).join(' ');
    list.at(-1)!.push(words.length === 1 ? words[0]! : { text, value: text });
    words = [];
    return true;
  };
  for (const part of isInBrackets ? parts.slice(1, -1) : parts) {
    if (typeof part !== 'string') words.push(part);
    else if (part === '[' || part === ']' || !endWord()) return undefined;
    else if (part === ',') list.push([]);
  }
  return endWord() ? { list, isInBrackets } : undefined;
}
