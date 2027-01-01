// Our engine for all of it: the language and the geometry.

import fs from 'node:fs';
import path from 'node:path';
import { root } from './corpora.mjs';
import { measureMesh, measureOutlines } from './measure.mjs';
import { run, toLog } from './own-language.mjs';
import { FONT_FILES } from '../../src/engine/fonts.ts';
import { Geometry } from '../../src/geometry/geometry.ts';
import { writeCsg } from '../write-csg.ts';

const wasm = await WebAssembly.compile(fs.readFileSync(path.join(root, 'node_modules', 'manifold-3d', 'manifold.wasm')));
const geometry = new Geometry(wasm);
const fonts = Object.fromEntries(FONT_FILES.map((name) => [name, fs.readFileSync(path.join(root, 'vendor', 'liberation-fonts', name))]));

/** Where the two halves of the engine meet. Messages go to the same log. */
export function build({ nodes, log, fontFiles }, files) {
  // A font only counts if the model says `use` for it.
  const wanted = Object.fromEntries([...files].filter(([file]) => fontFiles.has(file) || !/\.(ttf|otf)$/i.test(file)));
  return geometry.build(nodes, { files: wanted, fonts }, (kind, message, place) => log.report(kind, message, place));
}

export async function evaluate(model, project) {
  const csg = run(model, project);
  const text = csg.nodes && writeCsg(csg.nodes);
  const final = run(model, project, { $preview: false });
  if (!final.nodes) return { log: toLog(csg), csg: text, ms: { language: Math.round(csg.ms), total: Math.round(csg.ms) } };
  const start = performance.now();
  const { mesh, outlines } = await build(final, project.files);
  const ms = performance.now() - start;
  // SVG, which the other engine's shapes are measured from, has y going down.
  const shape = outlines ? measureOutlines(outlines.map((outline) => outline.map(([x, y]) => [x, -y]))) : mesh && measureMesh(mesh);
  return { log: toLog(final), csg: text, shape, ms: { language: Math.round(final.ms), total: Math.round(final.ms + ms) } };
}
