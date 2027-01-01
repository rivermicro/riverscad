// Reads OFF files: a list of points and a list of faces, which can have colours.

import type { Triangulate } from '../geometry/extrude';
import type { Vector3 } from '../lang/tree';
import { type Color, Faces } from './faces.ts';
import { Lines, toNumber } from './lines.ts';
import type { Part, Report } from './part';

export function readOff(text: string, path: string, report: Report, triangulate: Triangulate): Part[] {
  const lines = new Lines(text);
  let line = '';
  /** The words of the next line that is not empty. */
  const next = (): string[] | undefined => {
    for (let read = lines.read(); read !== undefined; read = lines.read()) {
      line = read.replace(/#.*/, '').trim();
      if (line) return line.split(/\s+/);
    }
    lines.number++;
    line = '';
    return undefined;
  };
  const fail = (what: string): Part[] => {
    report('ERROR', `OFF File line ${lines.number}, ${what} line '${line}' importing file '${path}'`);
    return [];
  };

  let words = next();
  // The letters say what else there is for each point. Only the place is of use here.
  const header = words && /^(ST)?(C)?(N)?(4)?(n)?OFF$/.exec(words[0]!);
  if (header) {
    if (header[4]) return fail('unhandled vertex dimensions (4)');
    if (header[5]) return fail('unhandled vertex dimensions');
    if (words![1] === 'BINARY') return fail('binary OFF format not supported');
    words = words!.length > 1 ? words!.slice(1) : next();
  }
  if (!words) return fail('bad header: end of file');
  if (words.length < 2 || words.length > 3) return fail('bad header: missing data');
  const [pointCount, faceCount] = words.map(toNumber) as [number, number];
  if (![pointCount, faceCount].every((count) => Number.isInteger(count) && count >= 0)) return fail('bad header: bad data');
  if (!pointCount || !faceCount) return fail('bad header: not enough data');

  const faces = new Faces(triangulate);
  for (let i = 0; i < pointCount; i++) {
    words = next();
    if (!words) return fail('reading vertices: end of file');
    if (words.length < 3) return fail("can't parse vertex: not enough data");
    const point: Vector3 = [toNumber(words[0]!), toNumber(words[1]!), toNumber(words[2]!)];
    if (point.some(Number.isNaN)) return fail("can't parse vertex: bad data");
    faces.points.push(point);
  }
  for (let i = 0; i < faceCount; i++) {
    words = next();
    if (!words) return fail('reading faces: end of file');
    const [count, ...rest] = words.map(toNumber) as [number, ...number[]];
    if (!Number.isInteger(count) || count < 0) return fail("can't parse face: bad data");
    if (rest.length < count) return fail("can't parse face: missing indices");
    const corners = rest.slice(0, count);
    if (!corners.every(Number.isInteger)) return fail("can't parse face: bad data");
    const wrong = corners.find((corner) => !(corner >= 0 && corner < pointCount));
    if (wrong !== undefined) fail(`ignored bad face vertex index: ${wrong}`);
    else faces.add(corners, toColor(words.slice(1 + count), rest.slice(count)));
  }
  return faces.toParts();
}

/** Colours go to 255, or to 1 if they are written with a decimal point. One number alone is a place in a list that we do not have. */
function toColor(words: string[], values: number[]): Color | undefined {
  if (values.length < 3 || values.slice(0, 4).some(Number.isNaN)) return undefined;
  const scale = words.slice(0, 4).some((word) => word.includes('.')) ? 255 : 1;
  const [r, g, b, a = 255 / scale] = values.map((value) => Math.min(255, Math.max(0, value)));
  const toByte = (value: number) => Math.min(255, Math.trunc(value * scale));
  return [toByte(r!), toByte(g!), toByte(b!), Math.max(1, toByte(a))]; // an alpha of zero stands for no colour
}
