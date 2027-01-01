// Makes broken and odd sources out of good ones, the same ones every time.

import { tokenize } from '../../src/lang/lexer.ts';
import { SourceFile } from '../../src/lang/source.ts';

const EXTRA = ['(', ')', '[', ']', '{', '}', ';', ',', '=', ':', '?', '.', '+', '-', '!', '#', '%', '*', '^', '<', '==', '&&', '|', '~', 'x', '1', '2.5', '"s"', 'if', 'else', 'for', 'let', 'each', 'echo', 'assert', 'function', 'module', 'true', 'undef', '(a)', '[1]', 'f(', '@', '"', '/*', '//'];

/** A random number generator that depends on a text. */
function randomFrom(text) {
  let state = 2166136261;
  for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 16777619);
  return (limit) => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) + 1;
    return ((state ^ (state >>> 13)) >>> 0) % limit;
  };
}

/** Takes out references to other files, to save time, and changes a few tokens unless the seed is 0. */
export function mutate(source, seed) {
  const text = source.replace(/\b(use|include)\s*<[^>\n]*>/g, '');
  if (seed === '0') return text;
  const random = randomFrom(`${seed} ${text}`);
  const tokens = tokenize(new SourceFile('', text)).tokens.slice(0, -1);
  if (!tokens.length) return text;
  const edits = Array.from({ length: 1 + random(2) }, () => {
    const token = tokens[random(tokens.length)];
    const other = tokens[random(tokens.length)];
    const extra = random(2) ? EXTRA[random(EXTRA.length)] : text.slice(other.start, other.end);
    return [
      { start: token.start, end: token.end, text: '' },
      { start: token.start, end: token.end, text: ` ${extra} ` },
      { start: token.start, end: token.start, text: ` ${extra} ` },
      { start: token.end, end: token.end, text: ` ${text.slice(token.start, token.end)} ` },
    ][random(4)];
  });
  return edits.sort((a, b) => b.start - a.start).reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), text);
}

/** The source for a name like `model.scad~3`: the third variant of that model. Variant 0 is the model itself, without other files. */
export function variantOf(name, read) {
  const [, model, seed] = /^(.*?)(?:~(\d+))?$/.exec(name);
  return { model, source: seed ? mutate(read(model), seed) : read(model) };
}
