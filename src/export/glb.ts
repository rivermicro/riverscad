// Writes solids as GLB, the binary kind of glTF 2.0, for viewers and the web.

import { DEFAULT_COLOR, type ExportMesh } from './mesh.ts';

const FLOAT = 5126;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

/** glTF has colours in linear light. */
const toLinear = (value: number): number => {
  const part = value / 255;
  return Number((part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4).toFixed(6));
};

export function writeGlb({ positions, indices, colors }: ExportMesh): Uint8Array {
  // Each colour is a material, with its own list of triangles.
  const groups = new Map<string, number[]>();
  for (let t = 0; t < indices.length / 3; t++) {
    const given = colors.subarray(t * 4, t * 4 + 4);
    const key = (given[3] ? [...given] : DEFAULT_COLOR).join(' ');
    const corners = indices.subarray(t * 3, t * 3 + 3);
    const group = groups.get(key);
    if (group) group.push(...corners);
    else groups.set(key, [...corners]);
  }

  const points = Float32Array.from(positions);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  points.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3]!, value);
    max[i % 3] = Math.max(max[i % 3]!, value);
  });

  const bufferViews: object[] = [{ buffer: 0, byteOffset: 0, byteLength: points.byteLength, target: ARRAY_BUFFER }];
  const accessors: object[] = [{ bufferView: 0, componentType: FLOAT, count: points.length / 3, type: 'VEC3', min, max }];
  const materials: object[] = [];
  const primitives: object[] = [];
  let length = points.byteLength;
  for (const [key, corners] of groups) {
    const [red, green, blue, alpha] = key.split(' ').map(Number) as [number, number, number, number];
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: [toLinear(red), toLinear(green), toLinear(blue), Number((alpha / 255).toFixed(6))], metallicFactor: 0, roughnessFactor: 0.75 },
      ...(alpha < 255 && { alphaMode: 'BLEND' }),
    });
    // Without normals, viewers have to show flat faces, as they should.
    primitives.push({ attributes: { POSITION: 0 }, indices: accessors.length, material: primitives.length });
    accessors.push({ bufferView: bufferViews.length, componentType: UNSIGNED_INT, count: corners.length, type: 'SCALAR' });
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: corners.length * 4, target: ELEMENT_ARRAY_BUFFER });
    length += corners.length * 4;
  }

  const half = Math.SQRT1_2;
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    // glTF has metres, and Y going up.
    nodes: [{ mesh: 0, rotation: [-half, 0, 0, half], scale: [0.001, 0.001, 0.001] }],
    meshes: [{ primitives }],
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  });
  const text = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));

  const bytes = new Uint8Array(12 + 8 + text.length + 8 + length);
  const view = new DataView(bytes.buffer);
  const header = (at: number, ...values: number[]) => values.forEach((value, i) => view.setUint32(at + i * 4, value, true));
  header(0, 0x46546c67, 2, bytes.length); // "glTF"
  header(12, text.length, 0x4e4f534a); // "JSON"
  bytes.set(text, 20);
  let at = 20 + text.length;
  header(at, length, 0x004e4942); // "BIN"
  at += 8;
  for (const value of points) view.setFloat32(at, value, true), (at += 4);
  for (const corners of groups.values()) for (const corner of corners) view.setUint32(at, corner, true), (at += 4);
  return bytes;
}
