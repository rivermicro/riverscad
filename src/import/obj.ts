// Reads OBJ files: points, and faces that refer to them.

import type { Triangulate } from '../geometry/extrude';
import type { Vector3 } from '../lang/tree';
import { Faces } from './faces.ts';
import { Lines, toNumber } from './lines.ts';
import type { Part, Report } from './part';

/** Statements that say nothing about the shape, or are about lines, points and curved surfaces. */
const IGNORED = new Set(
  'vt vn vp g o s mg usemtl mtllib usemap maplib l p deg bmat step cstype curv curv2 surf parm trim hole scrv sp end con bevel c_interp d_interp lod shadow_obj trace_obj ctech stech call csh'.split(' '),
);

/** A file that is not OBJ at all would have something to say about each line. */
const MAX_WARNINGS = 10;

export function readObj(text: string, path: string, report: Report, triangulate: Triangulate): Part[] {
  const faces = new Faces(triangulate);
  const lines = new Lines(text.replace(/^\ufeff/, ''));
  let warnings = 0;
  const warn = (message: string) => {
    if (++warnings <= MAX_WARNINGS) report('WARNING', message);
  };
  for (let line = lines.read(); line !== undefined; line = lines.read()) {
    while (line.endsWith('\\')) line = `${line.slice(0, -1)} ${lines.read() ?? ''}`;
    const comment = line.indexOf('#');
    if (comment >= 0) line = line.slice(0, comment).trim();
    if (!line) continue;
    const [statement, ...words] = line.split(/\s+/) as [string, ...string[]];
    if (statement === 'v') {
      // There can be a weight or a colour after the place.
      const point = words.slice(0, 3).map(toNumber);
      if (point.length < 3 || point.some(Number.isNaN)) {
        report('ERROR', `OBJ File line ${lines.number}, can't parse vertex line '${line}' importing file '${path}'`);
        return [];
      }
      faces.points.push(point as Vector3);
    } else if (statement === 'f') {
      const count = faces.points.length;
      // Each corner is a point/texture/normal. Numbers below zero count back from the last point.
      const corners = words.map((word) => {
        const index = toNumber(word.split('/', 1)[0]!);
        return index < 0 ? count + index : index - 1;
      });
      if (corners.every((corner) => Number.isInteger(corner) && corner >= 0 && corner < count)) faces.add(corners);
      else warn(`Index out of range in line ${lines.number} of '${path}': '${line}'`);
    } else if (!IGNORED.has(statement)) {
      warn(`Unrecognized line ${lines.number} in '${path}': '${line}'`);
    }
  }
  return faces.toParts();
}
