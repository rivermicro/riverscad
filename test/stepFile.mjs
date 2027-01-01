// Builds models, and reads STEP files back, for the tests of exports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runLanguage } from '../src/engine/engine.ts';
import { Geometry } from '../src/geometry/geometry.ts';

const geometry = new Geometry(new WebAssembly.Module(fs.readFileSync(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url))));

export async function build(source) {
  const main = '/project/model.scad';
  const { nodes, report } = runLanguage({ main, files: { [main]: source }, libraries: [], dataFiles: [] }, false);
  const model = await geometry.build(nodes, { files: {}, fonts: {} }, report);
  return { ...model.mesh, positions: model.points };
}

/** The entities of a STEP file by name, with what they refer to, after checking what always has to be right. */
export function readStep(text) {
  const lines = text.slice(text.indexOf('DATA;\n') + 6, text.lastIndexOf('ENDSEC;')).trim().split('\n');
  const entities = new Map(lines.map((line) => {
    const [, name, type, rest] = /^(#\d+)=([A-Z_0-9]*)(.*);$/.exec(line);
    return [name, { name, type, rest, refs: rest.match(/#\d+/g) ?? [] }];
  }));
  for (const { refs } of entities.values()) for (const ref of refs) assert.ok(entities.has(ref), `${ref} is missing`);
  assert.ok(!/NaN|Infinity|undefined/.test(text));
  const all = (type) => [...entities.values()].filter((entity) => entity.type === type);
  const numbers = (name) => entities.get(name).rest.match(/-?\d+\.\d*(?:E[+-]?\d+)?/g).map(Number);
  const pointOf = (vertex) => numbers(entities.get(vertex).refs[0]);

  // Edges of a loop follow each other.
  for (const loop of all('EDGE_LOOP')) {
    const ends = loop.refs.map((ref) => {
      const oriented = entities.get(ref);
      const [from, to] = entities.get(oriented.refs[0]).refs;
      return oriented.rest.includes('.T.') ? [from, to] : [to, from];
    });
    ends.forEach(([, to], i) => assert.equal(to, ends[(i + 1) % ends.length][0]));
  }
  /** How often edges are used forwards and backwards. */
  const uses = new Map(all('EDGE_CURVE').map(({ name }) => [name, [0, 0]]));
  for (const { refs, rest } of all('ORIENTED_EDGE')) uses.get(refs[0])[rest.includes('.T.') ? 0 : 1]++;
  return { all, entities, numbers, pointOf, uses: [...uses.values()], count: (type) => all(type).length };
}

export const isClosed = ({ uses }) => uses.every(([forwards, backwards]) => forwards === 1 && backwards === 1);
