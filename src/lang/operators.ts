// What operators do with values of all types. Numbers are mostly handled before it comes to this.

import { compare, isEqual, typeName, type Value } from './values.ts';

/** Reports what is wrong, for example that types do not fit. */
export type Warn = (message: string, hasPlace?: boolean) => void;

const undefinedOperation = (a: Value, operator: string, b: Value) => `undefined operation (${typeName(a)} ${operator} ${typeName(b)})`;

export function add(a: Value, b: Value, warn?: Warn): Value {
  if (typeof a === 'number' && typeof b === 'number') return a + b;
  if (Array.isArray(a) && Array.isArray(b)) return zip(a, b, add);
  warn?.(undefinedOperation(a, '+', b));
  return undefined;
}

export function subtract(a: Value, b: Value, warn?: Warn): Value {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (Array.isArray(a) && Array.isArray(b)) return zip(a, b, subtract);
  warn?.(undefinedOperation(a, '-', b));
  return undefined;
}

/** As far as the shorter list goes. What is undefined inside lists gets no message. */
function zip(a: Value[], b: Value[], operate: (a: Value, b: Value) => Value): Value[] {
  const result: Value[] = [];
  for (let i = 0; i < a.length && i < b.length; i++) result.push(operate(a[i], b[i]));
  return result;
}

export function multiply(a: Value, b: Value, warn?: Warn): Value {
  if (typeof a === 'number') {
    if (typeof b === 'number') return a * b;
    if (Array.isArray(b)) return b.map((item) => multiply(a, item));
  } else if (Array.isArray(a)) {
    if (typeof b === 'number') return a.map((item) => multiply(item, b));
    if (Array.isArray(b)) return multiplyLists(a, b, warn);
  }
  warn?.(undefinedOperation(a, '*', b));
  return undefined;
}

function multiplyLists(a: Value[], b: Value[], warn?: Warn): Value {
  if (!a.length || !b.length) {
    warn?.('Multiplication is undefined on empty vectors');
    return undefined;
  }
  const [x, y] = [a[0], b[0]];
  if (typeof x === 'number' && typeof y === 'number') {
    if (a.length === b.length) return dot(a, b, warn);
    warn?.(`vector*vector requires matching lengths (${a.length} != ${b.length})`);
  } else if (Array.isArray(x) && typeof y === 'number') {
    return matrixByVector(a, b, warn);
  } else if (typeof x === 'number' && Array.isArray(y)) {
    if (a.length === b.length) return vectorByMatrix(a, b, warn);
    warn?.(`vector*matrix requires vector length to match matrix row count (${a.length} != ${b.length})`);
  } else if (Array.isArray(x) && Array.isArray(y)) {
    if (x.length !== b.length) {
      warn?.(`matrix*matrix requires left operand column count to match right operand row count (${x.length} != ${b.length})`);
      return undefined;
    }
    const result: Value[] = [];
    for (const [i, row] of a.entries()) {
      if (!Array.isArray(row) || row.length !== x.length) {
        warn?.(`matrix*matrix left operand row length does not match right operand row count (${Array.isArray(row) ? row.length : 0} != ${x.length}) at row ${i}`);
        return undefined;
      }
      const product = vectorByMatrix(row, b, warn);
      if (product === undefined) return undefined;
      result.push(product);
    }
    return result;
  } else {
    warn?.(`undefined vector*vector multiplication where first elements are types ${typeName(x)} and ${typeName(y)}`);
  }
  return undefined;
}

function dot(a: Value[], b: Value[], warn?: Warn): Value {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const product = multiply(a[i], b[i], warn);
    if (typeof product !== 'number') return undefined;
    sum += product;
  }
  return sum;
}

function matrixByVector(matrix: Value[], vector: Value[], warn?: Warn): Value {
  const result: Value[] = [];
  for (const [i, row] of matrix.entries()) {
    if (!Array.isArray(row) || row.length !== vector.length) {
      const first = matrix[0] as Value[];
      if (i > 0 && first.length === vector.length) warn?.(`Matrix must be rectangular. Problem at row ${i}`);
      else warn?.(`matrix*vector requires matrix column count to match vector length (${(row as Value[]).length} != ${vector.length})`);
      return undefined;
    }
    const sum = dot(row, vector, warn);
    if (sum === undefined) return undefined;
    result.push(sum);
  }
  return result;
}

function vectorByMatrix(vector: Value[], matrix: Value[], warn?: Warn): Value {
  const width = (matrix[0] as Value[]).length;
  const result: Value[] = [];
  for (let column = 0; column < width; column++) {
    let sum = 0;
    for (const [i, row] of matrix.entries()) {
      if (!Array.isArray(row) || row.length !== width) {
        warn?.(`Matrix must be rectangular. Problem at row ${i}`);
        return undefined;
      }
      const product = multiply(vector[i], row[column], warn);
      if (typeof product !== 'number') return undefined;
      sum += product;
    }
    result.push(sum);
  }
  return result;
}

export function divide(a: Value, b: Value, warn?: Warn): Value {
  if (typeof a === 'number' && typeof b === 'number') return a / b;
  if (Array.isArray(a) && typeof b === 'number') return a.map((item) => divide(item, b));
  if (typeof a === 'number' && Array.isArray(b)) return b.map((item) => divide(a, item));
  warn?.(undefinedOperation(a, '/', b));
  return undefined;
}

export function modulo(a: Value, b: Value, warn?: Warn): Value {
  if (typeof a === 'number' && typeof b === 'number') return a % b;
  warn?.(undefinedOperation(a, '%', b));
  return undefined;
}

export function power(a: Value, b: Value, warn?: Warn): Value {
  // JavaScript finds that one to the power of something unknown is unknown too.
  if (typeof a === 'number' && typeof b === 'number') return a === 1 ? 1 : a ** b;
  warn?.(undefinedOperation(a, '^', b));
  return undefined;
}

export function negate(value: Value, warn?: Warn): Value {
  if (typeof value === 'number') return -value;
  if (Array.isArray(value)) return value.map((item) => negate(item));
  warn?.(`undefined operation (-${typeName(value)})`);
  return undefined;
}

// ---- Bits. Numbers are taken as integers of 64 bits.

const MAX = 2n ** 63n - 1n;
const MIN = -(2n ** 63n);

function toInteger(value: number): bigint {
  if (Number.isNaN(value)) return 0n;
  if (value >= 2 ** 63) return MAX;
  return value <= -(2 ** 63) ? MIN : BigInt(Math.trunc(value));
}

const isSmall = (value: number) => value >= -0x80000000 && value <= 0x7fffffff;

export function bitwise(operator: '&' | '|' | '<<' | '>>', a: Value, b: Value, warn?: Warn): Value {
  if (typeof a !== 'number' || typeof b !== 'number') {
    warn?.(undefinedOperation(a, operator, b));
    return undefined;
  }
  if (operator === '&' || operator === '|') {
    if (isSmall(a) && isSmall(b)) return operator === '&' ? a & b : a | b;
    const [x, y] = [toInteger(a), toInteger(b)];
    return Number(operator === '&' ? x & y : x | y);
  }
  if (b < 0 || b >= 64) {
    warn?.(b < 0 ? 'negative shift' : 'shift too large');
    return undefined;
  }
  const [x, y] = [toInteger(a), toInteger(b)];
  return Number(operator === '<<' ? BigInt.asIntN(64, x << y) : x >> y);
}

export function invert(value: Value, warn?: Warn): Value {
  if (typeof value === 'number') return isSmall(value) ? ~value : Number(~toInteger(value));
  warn?.(`undefined operation (~${typeName(value)})`);
  return undefined;
}

// ---- Comparison

const mismatch = (a: Value, operator: string, b: Value) =>
  `${typeName(a) === typeName(b) ? 'operation undefined' : 'undefined operation'} (${typeName(a)} ${operator} ${typeName(b)})`;

export function order(operator: '<' | '<=' | '>' | '>=', a: Value, b: Value, warn: Warn): Value {
  // Inside lists, "more" is "less" the other way around. Messages about that do not say where it is.
  const onMismatch = (x: Value, y: Value) => warn(mismatch(x, '<', y), false);
  const isSwapped = operator === '>' || operator === '<=';
  const found = isSwapped ? compare(b, a, onMismatch) : compare(a, b, onMismatch);
  if (found === undefined) {
    if (!Array.isArray(a) || !Array.isArray(b)) warn(mismatch(a, operator, b));
    return undefined;
  }
  const result = isSwapped ? -found : found;
  switch (operator) {
    case '<':
      return result < 0;
    case '<=':
      return result <= 0;
    case '>':
      return result > 0;
    case '>=':
      return result >= 0;
  }
}

export { isEqual };
