// Tests how the progress of a run is told.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Geometry } from '../src/geometry/geometry.ts';
import { runLanguage } from '../src/engine/engine.ts';
import { expectedFor, toProgress, watchProgress } from '../src/webview/progress.ts';
import fs from 'node:fs';

test('the percentage goes by the last run', () => {
  assert.deepEqual(toProgress(0, 4000), { percent: 0, text: '\u20070%' });
  assert.deepEqual(toProgress(1999, 4000), { percent: 49, text: '49%' });
  assert.deepEqual(toProgress(3999, 4000), { percent: 99, text: '99%' });
});

test('without a good estimate there are seconds', () => {
  assert.deepEqual(toProgress(900, undefined), { text: '' });
  assert.deepEqual(toProgress(2900, undefined), { text: '2 s' });
  assert.deepEqual(toProgress(4000, 4000), { text: '4 s' }); // slower than the last time
  assert.deepEqual(toProgress(400, 800), { text: '' }); // over before it helps
});

test('exports go by the first render until there has been one', () => {
  assert.equal(expectedFor('export-stl', { 'render-new': 3, render: 1, 'export-step': 9 }), 3);
  assert.equal(expectedFor('export-stl', { 'render-new': 3, 'export-stl': 2 }), 2);
  assert.equal(expectedFor('preview', { 'preview-new': 3 }), undefined);
});

test('only changes are told, until it stops', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const told = [];
  const stop = watchProgress(undefined, ({ text }) => told.push(text));
  const wait = (ms) => {
    for (let i = 0; i < ms; i += 200) {
      now += 200;
      t.mock.timers.tick(200);
    }
  };
  wait(2400);
  assert.deepEqual(told, ['1 s', '2 s']);
  stop();
  wait(2000);
  assert.equal(told.length, 2);
});

test('files that are read are named', async () => {
  const geometry = new Geometry(new WebAssembly.Module(fs.readFileSync(new URL('../node_modules/manifold-3d/manifold.wasm', import.meta.url))));
  const main = '/project/m.scad';
  const files = { [main]: 'import("a.off"); surface("b.dat"); cube(1);', '/project/a.off': 'OFF 3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n', '/project/b.dat': '1 2\n3 4\n' };
  const { nodes, report } = runLanguage({ main, files, libraries: [], dataFiles: [] }, false);
  const read = [];
  await geometry.build(nodes, { files, fonts: {}, onReading: (file) => read.push(file) }, report);
  assert.deepEqual(read, ['/project/a.off', undefined, '/project/b.dat', undefined]);
});
