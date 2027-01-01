// What variables can hold. Values never change once they are made, so they can be shared.

import type { Frame, FunctionDefinition } from './expressions';
import { printExpression, printNumber } from './print.ts';

export class Range {
  readonly begin: number;
  readonly step: number;
  readonly end: number;

  constructor(begin: number, step: number, end: number) {
    this.begin = begin;
    this.step = step;
    this.end = end;
  }

  /** How many values there are. */
  get length(): number {
    const { begin, step, end } = this;
    if (Number.isNaN(begin) || Number.isNaN(step) || Number.isNaN(end)) return 0;
    if (begin === end) return step === 0 ? 0 : 1;
    if (step >= 0 ? begin > end : begin < end) return 0;
    if (!Number.isFinite(step)) return 1;
    if (step === 0 || !Number.isFinite(begin) || !Number.isFinite(end)) return Infinity;
    // 0:0.1:1 has eleven values, though ten steps of 0.1 can be a little more than 1.
    return Math.floor((end - begin) / step + STEP_TOLERANCE) + 1;
  }

  at(index: number): number {
    return index === 0 ? this.begin : this.begin + index * this.step;
  }
}
const STEP_TOLERANCE = 1e-6;

/** A function as a value, with the variables around it. */
export class FunctionValue {
  readonly definition: FunctionDefinition;
  readonly frame: Frame;

  constructor(definition: FunctionDefinition, frame: Frame) {
    this.definition = definition;
    this.frame = frame;
  }
}

/** `undefined` is undef. */
export type Value = number | string | boolean | undefined | Value[] | Range | FunctionValue;

export type TypeName = 'undefined' | 'bool' | 'number' | 'string' | 'vector' | 'range' | 'function';

export function typeName(value: Value): TypeName {
  switch (typeof value) {
    case 'number':
    case 'string':
    case 'undefined':
      return typeof value as TypeName;
    case 'boolean':
      return 'bool';
  }
  if (Array.isArray(value)) return 'vector';
  return value instanceof Range ? 'range' : 'function';
}

export function isTrue(value: Value): boolean {
  if (typeof value === 'object') return !Array.isArray(value) || value.length > 0;
  return !!value || value !== value; // not a number is true
}

/** As echo() shows it. */
export function print(value: Value): string {
  if (typeof value === 'string') return `"${value}"`;
  if (Array.isArray(value)) return `[${value.map(print).join(', ')}]`;
  return toText(value);
}

/** As str() writes it. */
export function toText(value: Value): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return printNumber(value);
  if (typeof value === 'boolean') return String(value);
  if (value === undefined) return 'undef';
  if (Array.isArray(value)) return print(value);
  if (value instanceof Range) return `[${printNumber(value.begin)} : ${printNumber(value.step)} : ${printNumber(value.end)}]`;
  return printExpression(value.definition.node);
}

export function isEqual(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!isEqual(a[i], b[i])) return false;
    return true;
  }
  return a instanceof Range && b instanceof Range && compareRanges(a, b) === 0;
}

/**
 * Negative, zero or positive, NaN if neither holds, or undefined if the two cannot be
 * compared. `onMismatch` is told about values inside lists for which that is so.
 */
export function compare(a: Value, b: Value, onMismatch?: (a: Value, b: Value) => void): number | undefined {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : a === b ? 0 : NaN;
  if (typeof a === 'string' && typeof b === 'string') return a === b ? 0 : isLess(a, b) ? -1 : 1;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (Array.isArray(a) && Array.isArray(b)) return compareLists(a, b, onMismatch);
  if (a instanceof Range && b instanceof Range) return compareRanges(a, b);
  return undefined;
}

function compareLists(a: Value[], b: Value[], onMismatch?: (a: Value, b: Value) => void): number | undefined {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compare(a[i], b[i], onMismatch);
    if (order === undefined && !(Array.isArray(a[i]) && Array.isArray(b[i]))) onMismatch?.(a[i], b[i]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** By the values in them, so those without any are all the same. */
function compareRanges(a: Range, b: Range): number {
  if (!a.length || !b.length) return Math.sign(a.length) - Math.sign(b.length);
  return a.begin - b.begin || a.step - b.step || (a.length === b.length ? 0 : a.length - b.length);
}

/** In the order of Unicode, where characters beyond 0xffff come last. */
function isLess(a: string, b: string): boolean {
  if (!hasPairs(a) && !hasPairs(b)) return a < b;
  const [x, y] = [[...a], [...b]];
  const at = x.findIndex((character, i) => character !== y[i]);
  return at < 0 || (at < y.length && x[at]!.codePointAt(0)! < y[at]!.codePointAt(0)!);
}

const hasPairs = (text: string) => /[\ud800-\udfff]/.test(text);

// JavaScript counts some characters as two. Loops ask for one character after the other.
let lastText = '';
let lastCharacters: string[] | undefined;

/** The characters of a text that has any that JavaScript counts as two. */
function charactersOf(text: string): string[] | undefined {
  if (text !== lastText) {
    lastText = text;
    lastCharacters = hasPairs(text) ? [...text] : undefined;
  }
  return lastCharacters;
}

export const textLength = (text: string): number => (charactersOf(text) ?? text).length;
export const characterAt = (text: string, index: number): string | undefined => (charactersOf(text) ?? text)[index];
export const toCharacters = (text: string): string[] => [...text];
