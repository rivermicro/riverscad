// Reads STL files, which are either text or binary.

import type { TriangleMesh } from '../geometry/mesh';
import { Lines, toNumber, toText } from './lines.ts';
import type { Part, Report } from './part';

const HEADER = 84;
const BYTES_PER_TRIANGLE = 50;

export function readStl(content: Uint8Array, path: string, report: Report): Part[] {
  const view = new DataView(content.buffer, content.byteOffset, content.byteLength);
  // Binary files can start with "solid" too, so their size decides.
  if (content.length >= HEADER) {
    const count = view.getUint32(HEADER - 4, true);
    if (content.length === HEADER + count * BYTES_PER_TRIANGLE) return count ? [{ mesh: readBinary(view, count) }] : [];
    const text = toText(content);
    if (/^\s*solid/i.test(text)) return readText(text, path, report);
  }
  report('ERROR', `STL format not recognized in '${path}'.`);
  return [];
}

function readBinary(view: DataView, count: number): TriangleMesh {
  const points = new Float64Array(count * 9);
  for (let t = 0, at = 0; t < count; t++) {
    const first = HEADER + t * BYTES_PER_TRIANGLE + 12; // after the normal
    for (let k = 0; k < 36; k += 4) points[at++] = view.getFloat32(first + k, true);
  }
  return { points, triangles: countUp(count * 3) };
}

const countUp = (count: number): Uint32Array => {
  const list = new Uint32Array(count);
  for (let i = 0; i < count; i++) list[i] = i;
  return list;
};

function readText(text: string, path: string, report: Report): Part[] {
  const points: number[] = [];
  const lines = new Lines(text);
  const fail = (what: string, line: string) => report('ERROR', `STL line ${lines.number}, ${what} line '${line}' importing file '${path}'`);
  const part = (): Part[] => (points.length ? [{ mesh: { points: Float64Array.from(points), triangles: countUp(points.length / 3) } }] : []);
  let corners = -1; // below zero outside of a loop
  let last = '';
  for (let line = lines.read(); line !== undefined; line = lines.read()) {
    if (!line) continue;
    last = line;
    if (/^vertex\b/i.test(line)) {
      if (corners === 3) {
        fail('extra vertex', line);
        return [];
      }
      const numbers = line.split(/\s+/).slice(1).map(toNumber);
      if (numbers.length !== 3 || numbers.some(Number.isNaN)) {
        fail("can't parse vertex", line);
        return [];
      }
      points.push(numbers[0]!, numbers[1]!, numbers[2]!);
      corners = Math.max(corners, 0) + 1;
    } else if (/^outer\b/i.test(line)) {
      corners = 0;
    } else if (/^endloop\b/i.test(line)) {
      if (corners < 3) {
        fail('missing vertex', line);
        points.length -= Math.max(corners, 0) * 3;
      }
      corners = -1;
    } else if (/^endsolid\b/i.test(line)) {
      // OpenSCAD reads only the first one, and a model should be the same in both.
      for (let more = lines.read(); more !== undefined; more = lines.read()) {
        if (!/^facet\b/i.test(more)) continue;
        report('WARNING', `Only the first solid of '${path}' is used, as it has several`);
        break;
      }
      return part();
    }
  }
  fail('file incomplete', last);
  if (corners > 0) points.length -= (corners % 3) * 3;
  return part();
}
