// Recognises shapes that are the same as an earlier one.

import type { TreeNode } from '../lang/tree';

/** What tells a shape from others, apart from its children and its place in the source. */
export function describe(node: TreeNode): string {
  const parts: string[] = [];
  const add = (value: unknown): void => {
    if (Array.isArray(value)) {
      parts.push('[');
      value.forEach(add);
      parts.push(']');
    } else if (value && typeof value === 'object') {
      for (const [name, inner] of Object.entries(value)) {
        parts.push(name);
        add(inner);
      }
    } else {
      parts.push(typeof value === 'string' ? JSON.stringify(value) : String(value));
    }
  };
  for (const [name, value] of Object.entries(node)) {
    if (name === 'children' || name === 'modifiers' || name === 'source') continue;
    parts.push(name);
    // Lists can be long, and a text of all numbers would take longer than building the shape.
    if (name === 'points' || name === 'faces' || name === 'paths') parts.push(fingerprint(value as number[][] | undefined));
    else add(value);
  }
  return parts.join(' ');
}

/** A hash of 128 bits, of all numbers and how they are divided into lists. */
function fingerprint(lists: number[][] | undefined): string {
  if (!lists) return 'none';
  let [a, b, c, d] = [0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344];
  const number = new Float64Array(1);
  const bits = new Uint32Array(number.buffer);
  const mix = (value: number) => {
    number[0] = value;
    a = Math.imul(a ^ bits[0]!, 0x9e3779b1);
    b = Math.imul(b ^ bits[1]!, 0x85ebca6b);
    a ^= b >>> 13;
    b ^= a >>> 16;
    c = Math.imul(c ^ bits[1]! ^ (bits[0]! >>> 7), 0xc2b2ae35);
    d = Math.imul(d ^ bits[0]! ^ (bits[1]! << 5), 0x27d4eb2f);
    c ^= d >>> 15;
    d ^= c >>> 14;
  };
  for (const list of lists) {
    mix(list.length);
    for (const value of list) mix(value);
  }
  return [lists.length, a, b, c, d].map((part) => (part >>> 0).toString(36)).join('.');
}
