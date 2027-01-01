// Our engine, with a check of its exports: OpenSCAD reads each file that we write, and has to
// find the same shape in it.
//
//   npm run compare -- --candidate ./own-exports.mjs --timeout 120

import { compareShapes } from './compare.mjs';
import { measureMesh, measureOutlines, measureSvg } from './measure.mjs';
import { runOnce } from './openscad.mjs';
import { build, evaluate as evaluateAll } from './own-geometry.mjs';
import { run } from './own-language.mjs';
import { parseOff } from './reference/off.ts';
import { FORMATS_2D, FORMATS_3D } from '../../src/engine/formats.ts';
import { writeFlat } from '../../src/export/flat.ts';
import { writeSolid } from '../../src/export/solid.ts';

/** OpenSCAD can't read these. */
const UNREADABLE = new Set(['step', 'glb', 'ply']);

const toGrid = (value) => Math.round(value * 1024) / 1024;
const toOrigin = (shape) => shape && { ...shape, min: [0, 0], max: shape.max.map((value, k) => value - shape.min[k]) };
/** SVG has y going down. */
const flip = (shape) => shape && { ...shape, min: [shape.min[0], -shape.max[1]], max: [shape.max[0], -shape.min[1]] };

export async function evaluate(model, project) {
  const result = await evaluateAll(model, project);
  const final = run(model, project, { $preview: false });
  if (!final.nodes) return result;
  const { mesh, points, outlines } = await build(final, project.files);
  const problems = [];
  const check = async (format, data, expected, readBack, output = 'off') => {
    const source = `import("model.${format}");`;
    const files = [['/check/check.scad', source], [`/check/model.${format}`, data]];
    const { text, log } = await runOnce('/check/check.scad', files, [], output);
    const difference = compareShapes(expected, text && readBack(text));
    if (difference) problems.push(`${format}: ${difference} ${log.filter((line) => line.severity !== 'info').map((line) => line.text)}`);
  };
  if (outlines) {
    // OpenSCAD puts an SVG drawing where its page is, and moves points from a DXF file to a grid.
    const expected = { svg: toOrigin(measureOutlines(outlines)), dxf: measureOutlines(outlines.map((outline) => outline.map((point) => point.map(toGrid)))) };
    const readBack = { svg: (text) => toOrigin(measureSvg(text)), dxf: (text) => flip(measureSvg(text)) };
    for (const { format } of FORMATS_2D) await check(format, writeFlat(format, outlines), expected[format], readBack[format], 'svg');
  } else if (mesh) {
    for (const { format } of FORMATS_3D) {
      if (UNREADABLE.has(format)) continue;
      const data = await writeSolid(format, { ...mesh, positions: points });
      // Solids that touch get the same points when they are read, so they count as one, or as not closed.
      const measure = (shape) => ({ ...measureMesh(shape), parts: 1, closed: true });
      if (data) await check(format, data, measure(mesh), (text) => measure(parseOff(text)));
    }
  }
  return problems.length ? { failure: `an export with another shape. ${problems.join('; ')}` } : result;
}
