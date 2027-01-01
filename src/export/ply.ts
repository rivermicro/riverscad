// Writes solids as PLY, the binary kind. Faces have colours, so that points can stay shared.

import { DEFAULT_COLOR, type ExportMesh } from './mesh.ts';

export function writePly({ positions, indices, colors }: ExportMesh): Uint8Array {
  const isColored = colors.some((value, i) => i % 4 === 3 && value > 0);
  const count = indices.length / 3;
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${positions.length / 3}`,
    'property float x',
    'property float y',
    'property float z',
    `element face ${count}`,
    'property list uchar int vertex_indices',
    ...(isColored ? ['red', 'green', 'blue', 'alpha'].map((name) => `property uchar ${name}`) : []),
    'end_header\n',
  ].join('\n');
  const faceSize = isColored ? 17 : 13;
  const bytes = new Uint8Array(header.length + positions.length * 4 + count * faceSize);
  new TextEncoder().encodeInto(header, bytes);
  const view = new DataView(bytes.buffer);
  let at = header.length;
  for (let i = 0; i < positions.length; i++, at += 4) view.setFloat32(at, positions[i]!, true);
  for (let t = 0; t < count; t++, at += faceSize) {
    bytes[at] = 3;
    for (let k = 0; k < 3; k++) view.setInt32(at + 1 + k * 4, indices[t * 3 + k]!, true);
    if (isColored) bytes.set(colors[t * 4 + 3] ? colors.subarray(t * 4, t * 4 + 4) : DEFAULT_COLOR, at + 13);
  }
  return bytes;
}
