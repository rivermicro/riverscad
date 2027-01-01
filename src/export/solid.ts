// Writes solids in all the formats that we offer.

import type { StepFaces } from '../engine/formats';
import { writeGlb } from './glb.ts';
import { type ExportMesh, sharePoints, toNumberText as n } from './mesh.ts';
import { writePly } from './ply.ts';
import { writeStep } from './step.ts';
import { write3mf } from './threemf.ts';

export type SolidFormat = 'stl' | '3mf' | 'step' | 'glb' | 'ply' | 'off' | 'obj' | 'amf';

/** Undefined if all triangles turn out to be lines or points. */
export async function writeSolid(format: SolidFormat, mesh: ExportMesh, stepFaces?: StepFaces): Promise<Uint8Array | undefined> {
  const shared = sharePoints(mesh);
  if (!shared.indices.length) return undefined;
  const written = await WRITERS[format](shared, stepFaces);
  return typeof written === 'string' ? new TextEncoder().encode(written) : written;
}

const WRITERS: Record<SolidFormat, (mesh: ExportMesh, stepFaces?: StepFaces) => string | Uint8Array | Promise<Uint8Array>> = {
  stl: writeStl,
  '3mf': write3mf,
  step: (mesh, stepFaces) => writeStep(mesh, stepFaces),
  glb: writeGlb,
  ply: writePly,
  off: writeOff,
  obj: writeObj,
  amf: writeAmf,
};

/** The binary kind. */
function writeStl({ positions, indices }: ExportMesh): Uint8Array {
  const count = indices.length / 3;
  const bytes = new Uint8Array(84 + count * 50);
  // It must not start with "solid", as the text kind does.
  new TextEncoder().encodeInto('OpenSCAD model', bytes);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const corners = [0, 1, 2].map((k) => indices[t * 3 + k]! * 3);
    const p = corners.flatMap((corner) => [positions[corner]!, positions[corner + 1]!, positions[corner + 2]!]);
    [...normalOf(p), ...p].forEach((value, i) => view.setFloat32(84 + t * 50 + i * 4, value, true));
  }
  return bytes;
}

/** The direction that a triangle faces, or all zeros if it has no area. */
function normalOf(p: number[]): number[] {
  const [ux, uy, uz] = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
  const [vx, vy, vz] = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
  const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(...normal) || 1;
  return normal.map((value) => value / length);
}

/** One line for each group of three numbers. */
function* groups(list: ArrayLike<number>): Generator<[number, number, number]> {
  for (let i = 0; i < list.length; i += 3) yield [list[i]!, list[i + 1]!, list[i + 2]!];
}

function writeOff({ positions, indices, colors }: ExportMesh): string {
  const lines = [`OFF ${positions.length / 3} ${indices.length / 3} 0`];
  for (const [x, y, z] of groups(positions)) lines.push(`${n(x)} ${n(y)} ${n(z)}`);
  let at = 0;
  for (const [a, b, c] of groups(indices)) {
    const [red, green, blue, alpha] = colors.subarray(at, (at += 4));
    const color = !alpha ? '' : ` ${red} ${green} ${blue}${alpha < 255 ? ` ${alpha}` : ''}`;
    lines.push(`3 ${a} ${b} ${c}${color}`);
  }
  return `${lines.join('\n')}\n`;
}

function writeObj({ positions, indices }: ExportMesh): string {
  const lines: string[] = [];
  for (const [x, y, z] of groups(positions)) lines.push(`v ${n(x)} ${n(y)} ${n(z)}`);
  for (const [a, b, c] of groups(indices)) lines.push(`f ${a + 1} ${b + 1} ${c + 1}`);
  return `${lines.join('\n')}\n`;
}

function writeAmf({ positions, indices }: ExportMesh): string {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<amf unit="millimeter">', '<object id="0"><mesh>', '<vertices>'];
  for (const [x, y, z] of groups(positions)) lines.push(`<vertex><coordinates><x>${n(x)}</x><y>${n(y)}</y><z>${n(z)}</z></coordinates></vertex>`);
  lines.push('</vertices>', '<volume>');
  for (const [a, b, c] of groups(indices)) lines.push(`<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>`);
  lines.push('</volume>', '</mesh></object>', '</amf>');
  return `${lines.join('\n')}\n`;
}
