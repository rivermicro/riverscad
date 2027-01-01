import type { SourceFile, Span } from './source';

/**
 * `type` is the text itself for keywords and punctuation. Otherwise it is one of
 * name, number, string, use, include, end (of the file) and bad (a `message` says why).
 */
export interface Token extends Span {
  type: string;
  /** The name, the file to use or include, or the contents of the string. */
  text: string;
  value: number;
}

export interface LexerWarning extends Span {
  message: string;
  /** Whether this will stop working one day. */
  isDeprecated?: boolean;
}

export interface Tokens {
  tokens: Token[];
  warnings: LexerWarning[];
}

const KEYWORDS = new Set(['module', 'function', 'if', 'else', 'let', 'assert', 'echo', 'for', 'each', 'true', 'false', 'undef']);
const LONG_OPERATORS = new Set(['<=', '>=', '==', '!=', '&&', '||', '<<', '>>']);
const OPERATORS = '+-*/%^<>=!&|~?:;,.()[]{}#';

const NUMBER = /0x[0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const FILE_REFERENCE = /(use|include)[ \t\r\n]*</y;
const STRING_PART = /[^"\\\n\0]+/y;

const MAX_INTEGER = 2n ** 64n - 1n;

const SIMPLE_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"' };
const CODE_ESCAPE = /x[0-7][0-9a-fA-F]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{6}/y;

const isSpace = (code: number) => code === 32 || code === 10 || code === 13 || code === 9 || code === 0xa0;
const isDigit = (code: number) => code >= 48 && code <= 57;
const isNamePart = (code: number) => (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || isDigit(code) || code === 95;
const DOLLAR = 36;
const DOT = 46;

/** Splits a file into tokens. Never fails: what cannot be read becomes a `bad` token. */
export function tokenize(file: SourceFile): Tokens {
  const source = file.text;
  const tokens: Token[] = [];
  const warnings: LexerWarning[] = [];
  // A null character ends the file.
  const nul = source.indexOf('\0');
  const length = nul < 0 ? source.length : nul;
  let at = 0;

  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    return pattern.exec(source)?.[0];
  };
  const add = (type: string, end: number, text = '', value = 0) => {
    tokens.push({ type, file, start: at, end, text, value });
    at = end;
  };
  const warn = (message: string, start: number, end: number, isDeprecated = false) => warnings.push({ message, file, start, end, isDeprecated });
  /** Something that was opened but not closed takes the rest of the file with it. */
  const unterminated = (what: string, opening: number) => {
    tokens.push({ type: 'bad', file, start: at, end: at + opening, text: `This ${what} is never closed`, value: 0 });
    at = length;
  };

  const readString = () => {
    const start = at;
    let text = '';
    at++;
    for (;;) {
      text += match(STRING_PART) ?? '';
      at = STRING_PART.lastIndex || at;
      const next = at < length ? source[at] : undefined;
      if (next === undefined) {
        at = start;
        return unterminated('string', 1);
      }
      at++;
      if (next === '"') break;
      if (next === '\n') continue; // OpenSCAD leaves line breaks out
      const simple = SIMPLE_ESCAPES[source[at] ?? ''];
      const code = simple === undefined ? match(CODE_ESCAPE) : undefined;
      if (simple !== undefined) {
        text += simple;
        at++;
      } else if (code !== undefined) {
        const value = parseInt(code.slice(1), 16);
        const valid = value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff);
        text += valid ? String.fromCodePoint(value) : ' ';
        at += code.length;
      } else {
        warn('Undefined escape sequence', at - 1, at + 1); // only the backslash is left out
      }
    }
    const end = at;
    at = start;
    add('string', end, text);
  };

  const readReference = (): boolean => {
    const reference = match(FILE_REFERENCE);
    if (!reference) return false;
    const name = at + reference.length;
    const close = source.indexOf('>', name);
    const keyword = reference[0] === 'u' ? 'use' : 'include';
    if (close < 0 || close >= length) {
      unterminated(`${keyword} statement`, keyword.length);
    } else {
      // OpenSCAD forgets what was before a line break.
      for (let i = source.indexOf('\n', name); i >= 0 && i < close; i = source.indexOf('\n', i + 1)) {
        const what = keyword === 'use' ? "'use<>'" : "in 'include<>'";
        warn(`new lines ${what}-statement is not defined - behavior may change in the future`, i + 1, i + 1);
      }
      add(keyword, close + 1, source.slice(name, close).trimEnd().replace(/^[^]*\n/, '').trimStart());
    }
    return true;
  };

  /** The longest match wins: 2d is a name. If both are as long, it is a number. */
  const readWord = (): boolean => {
    const first = source.charCodeAt(at);
    let nameEnd = first === DOLLAR ? at + 1 : at;
    while (isNamePart(source.charCodeAt(nameEnd))) nameEnd++;
    if (nameEnd > length) nameEnd = length;
    const number = isDigit(first) || first === DOT ? (match(NUMBER) ?? '') : '';
    if (!number && nameEnd === at) return false;
    const name = source.slice(at, nameEnd);
    if ((name === 'use' || name === 'include') && readReference()) return true;
    const end = at + Math.max(number.length, name.length);
    if (number.length >= name.length) {
      let value = Number(number);
      if (value > Number.MAX_SAFE_INTEGER && /^(0x.*|\d+)$/.test(number)) {
        const exact = BigInt(number);
        if (number.startsWith('0x') && exact > MAX_INTEGER) {
          warn(`Hexadecimal constant "${number}" too large`, at, end);
          value = Number(MAX_INTEGER);
        } else if (exact > MAX_INTEGER || (BigInt(value) !== exact && exact !== MAX_INTEGER)) {
          warn(`Integer "${number}" cannot be represented precisely`, at, end);
        }
      }
      if (Number.isFinite(value)) add('number', end, number, value);
      else add('bad', end, 'This number is too large');
    } else {
      if (isDigit(first)) {
        warn(`Variable names starting with digits ("${name}") will be removed in future releases.`, at, end, true);
      }
      add(KEYWORDS.has(name) ? name : 'name', end, name);
    }
    return true;
  };

  while (at < length) {
    if (isSpace(source.charCodeAt(at))) {
      at++;
      continue;
    }
    if (readWord()) continue;
    const character = source[at]!;
    const pair = source.slice(at, at + 2);
    if (pair === '//') {
      const end = source.indexOf('\n', at);
      at = end < 0 ? length : end;
    } else if (pair === '/*') {
      const end = source.indexOf('*/', at + 2);
      if (end < 0 || end >= length) unterminated('comment', 2);
      else at = end + 2;
    } else if (character === '"') {
      readString();
    } else if (LONG_OPERATORS.has(pair)) {
      add(pair, at + 2);
    } else if (OPERATORS.includes(character)) {
      add(character, at + 1);
    } else {
      const code = source.codePointAt(at)!;
      const shown = code > 0x20 && code !== 0xfeff && code !== 0x200b ? `"${String.fromCodePoint(code)}"` : `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
      add('bad', at + String.fromCodePoint(code).length, `The character ${shown} can't be used here`);
    }
  }
  at = length;
  add('end', length);
  return { tokens, warnings };
}
