// Reads 3MF files: zip archives with models as XML, in which objects are made of meshes or of other objects.

import { transformMesh } from '../geometry/mesh.ts';
import type { Triangulate } from '../geometry/extrude';
import type { Matrix } from '../lang/tree';
import { type Color, Faces } from './faces.ts';
import { toNumber } from './lines.ts';
import type { Part } from './part';
import { type Attributes, readXml } from './xml.ts';
import type { Archive } from './zip';

/** Where an object is used: in the model itself or in another object. */
interface Use {
  id: string;
  /** The model file that the object is in, if it is another one. */
  path?: string;
  matrix?: Matrix;
}
interface ModelObject {
  parts: Part[];
  components: Use[];
}
interface ModelFile {
  objects: Map<string, ModelObject>;
  items: Use[];
}

/** The files in the archive that matter here. */
export const MODEL_FILES = /\.(model|rels)$/i;

/** What OpenSCAD and we write for parts without a colour. */
const DEFAULT_COLOR = /^#F9D72C/i;

/** Objects in objects in objects, which must not go in circles. */
const MAX_DEPTH = 50;

/** One part for each object in the scene. Throws an error if something is wrong with the file. */
export function readThreemf(archive: Archive, triangulate: Triangulate): Part[] {
  const files = new Map<string, ModelFile>();
  const load = (path: string): ModelFile => {
    const name = path.replace(/^\//, '');
    let file = files.get(name);
    if (!file) {
      const content = archive.get(name);
      if (!content) throw new Error(`there is no "${name}" in it`);
      files.set(name, (file = readModel(new TextDecoder().decode(content), triangulate)));
    }
    return file;
  };
  const collect = ({ id, path, matrix }: Use, from: string, depth: number): Part[] => {
    const place = path ?? from;
    const object = load(place).objects.get(id);
    if (!object) throw new Error(`there is no object ${id}`);
    if (depth > MAX_DEPTH) throw new Error('objects are made of each other');
    const parts = [...object.parts, ...object.components.flatMap((component) => collect(component, place, depth + 1))];
    return matrix ? parts.map(({ mesh, colors }) => ({ mesh: transformMesh(mesh, matrix), colors })) : parts;
  };
  const main = findMain(archive);
  return load(main).items.flatMap((item) => collect(item, main, 0));
}

function findMain(archive: Archive): string {
  const relations = archive.get('_rels/.rels');
  let main: string | undefined;
  if (relations) {
    readXml(new TextDecoder().decode(relations), {
      open(name, { Type, Target }) {
        if (name === 'Relationship' && Type?.endsWith('/3dmodel')) main ??= Target;
      },
      close() {},
    });
  }
  main ??= [...archive.keys()].find((name) => /\.model$/i.test(name));
  if (main === undefined) throw new Error('there is no model in it');
  return main;
}

function readModel(text: string, triangulate: Triangulate): ModelFile {
  const file: ModelFile = { objects: new Map(), items: [] };
  /** Colours by the number of their group and their place in it. */
  const groups = new Map<string, (Color | undefined)[]>();
  let group: (Color | undefined)[] = [];
  let object: ModelObject = { parts: [], components: [] };
  let outer: Attributes = {};
  let faces = new Faces(triangulate);

  const addTriangle = (attributes: Attributes) => {
    const corners = ['v1', 'v2', 'v3'].map((name) => toNumber(attributes[name] ?? ''));
    if (corners.some((corner) => !faces.points[corner])) throw new Error(`a triangle has a corner that does not exist: ${corners.join(', ')}`);
    const { pid = outer.pid, p1 = outer.pindex ?? '0', p2 = p1, p3 = p1 } = attributes;
    const colors = pid === undefined ? undefined : groups.get(pid);
    const [a, b, c] = [p1, p2, p3].map((index) => colors?.[Number(index)]);
    const mix = a && b && c && (p1 === p2 && p2 === p3 ? a : (a.map((value, i) => Math.round((value + b[i]! + c[i]!) / 3)) as Color));
    if (new Set(corners).size === 3) faces.add(corners, mix);
  };

  readXml(text, {
    open(name, attributes) {
      switch (name) {
        case 'basematerials':
        case 'colorgroup':
          groups.set(attributes.id ?? '', (group = []));
          break;
        case 'base':
          // How transparent it is does not count here, other than in a group of colours.
          group.push(toColor(attributes.displaycolor?.slice(0, 7)));
          break;
        case 'color':
          group.push(toColor(attributes.color));
          break;
        case 'object':
          outer = attributes;
          object = { parts: [], components: [] };
          file.objects.set(attributes.id ?? '', object);
          break;
        case 'mesh':
          faces = new Faces(triangulate);
          break;
        case 'vertex': {
          const [x, y, z] = [attributes.x, attributes.y, attributes.z].map((value) => toNumber(value ?? '')) as [number, number, number];
          if (Number.isNaN(x + y + z)) throw new Error('a point has a wrong number');
          faces.points.push([x, y, z]);
          break;
        }
        case 'triangle':
          addTriangle(attributes);
          break;
        case 'component':
          object.components.push(toUse(attributes));
          break;
        case 'item':
          file.items.push(toUse(attributes));
      }
    },
    close(name) {
      if (name === 'mesh') object.parts.push(...faces.toParts());
    },
  });
  return file;
}

function toUse(attributes: Attributes): Use {
  const { objectid: id = '', transform } = attributes;
  // This one has a prefix, which can be any.
  const path = Object.entries(attributes).find(([name]) => name.endsWith(':path'))?.[1];
  if (transform === undefined) return { id, path };
  const m = transform.trim().split(/\s+/).map(toNumber);
  if (m.length !== 12 || m.some(Number.isNaN)) throw new Error(`a transformation is wrong: ${transform}`);
  // Column by column.
  const matrix = [0, 1, 2].map((row) => [0, 3, 6, 9].map((column) => m[column + row]!));
  return { id, path, matrix: [...matrix, [0, 0, 0, 1]] };
}

function toColor(text: string | undefined): Color | undefined {
  const match = /^#(..)(..)(..)(..)?$/.exec(text ?? '');
  if (!match || DEFAULT_COLOR.test(text!)) return undefined;
  const [r, g, b, a] = match.slice(1).map((digits) => parseInt(digits ?? 'ff', 16));
  return [r!, g!, b!, Math.max(1, a!)]; // an alpha of zero stands for no colour
}
