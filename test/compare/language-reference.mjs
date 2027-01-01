// What OpenSCAD's engine makes of the language part of a model: its messages and CSG.

import { runOnce } from './openscad.mjs';

export async function evaluate(model, { files, libraries }) {
  const { log, text, ms } = await runOnce(model, files, libraries, 'csg');
  return { log: log.filter((line) => line.severity !== 'info').map((line) => line.text), csg: text, ms: Math.round(ms) };
}
