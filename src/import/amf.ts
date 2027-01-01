// Reads AMF files. Colours and arrangements in them are left out, as by OpenSCAD.

import type { Triangulate } from '../geometry/extrude';
import type { Vector3 } from '../lang/tree';
import { Faces } from './faces.ts';
import { toNumber } from './lines.ts';
import type { Part } from './part';
import { readXml } from './xml.ts';

/** One part for each object. Throws an error if something is wrong with the file. */
export function readAmf(text: string, triangulate: Triangulate): Part[] {
  const parts: Part[] = [];
  let faces = new Faces(triangulate);
  let numbers: Record<string, number> = {};
  let value = '';
  const take = (names: string[]): Vector3 => {
    const found = names.map((name) => numbers[name] ?? NaN);
    if (found.some(Number.isNaN)) throw new Error(`a number is wrong or missing: ${names.join(', ')}`);
    return found as Vector3;
  };
  let corners: Vector3[] = [];
  readXml(text, {
    open(name) {
      value = '';
      if (name === 'object') {
        faces = new Faces(triangulate);
        corners = [];
      } else if (name === 'coordinates' || name === 'triangle') numbers = {};
    },
    text: (piece) => (value += piece),
    close(name) {
      if (/^([xyz]|v[123])$/.test(name)) numbers[name] = toNumber(value.trim());
      else if (name === 'coordinates') faces.points.push(take(['x', 'y', 'z']));
      else if (name === 'triangle') corners.push(take(['v1', 'v2', 'v3']));
      else if (name === 'object') {
        for (const triangle of corners) {
          if (triangle.some((corner) => !faces.points[corner])) throw new Error(`a triangle has a corner that does not exist: ${triangle.join(', ')}`);
          faces.add(triangle);
        }
        parts.push(...faces.toParts());
      }
    },
  });
  return parts;
}
