// Compares all that a preview gets with what OpenSCAD's engine would give it: the mesh, its
// colours, `#` and `%` parts, messages and their places, imported files, parameters, and exports.
//
//   npm run compare:app -- --corpus bosl2 --filter examples
//   npm run compare:app -- --corpus bosl2 --every 4    one in four models, as this takes a while
//
// It runs the extension's worker, and provides files in the same way.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { FONT_FILES } from '../../src/engine/fonts.ts';
import { findProblems } from '../../src/engine/problems.ts';
import { compareLogs, compareShapes, tidyLog } from './compare.mjs';
import { loadCorpus, root } from './corpora.mjs';
import { measureMesh, measureSvg } from './measure.mjs';
import { defaultJobs, out, runModels } from './pool.mjs';

const WORKER = path.join(out, 'app-worker.mjs');
const vendor = path.join(root, 'vendor');
const MAX_ROUNDS = 5;

async function buildWorker() {
  const { outputFiles } = await build({
    entryPoints: [path.join(root, 'src', 'engine', 'worker.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    external: ['node:module'],
  });
  fs.writeFileSync(WORKER, outputFiles[0].text);
}

let setup;
let reference;
async function start() {
  globalThis.self = globalThis;
  await import(pathToFileURL(WORKER));
  reference = await import('./reference/app.mjs');
  setup = {
    kernel: await WebAssembly.compile(fs.readFileSync(path.join(root, 'node_modules', 'manifold-3d', 'manifold.wasm'))),
    fonts: Object.fromEntries(FONT_FILES.map((name) => [name, fs.readFileSync(path.join(vendor, 'liberation-fonts', name))])),
  };
}

async function runOwn(project, job) {
  const answers = {};
  globalThis.postMessage = (message) => Object.assign(answers, message);
  await globalThis.onmessage({ data: { ...setup, project, job } });
  return answers;
}

/** Runs a job again as long as it turns out to need more files, as the extension does. */
async function runWithFiles(run, project, files, job) {
  for (let round = 0; ; round++) {
    const answers = await run(project, job);
    const { dataFiles } = answers.result ?? answers.exported;
    const missing = dataFiles.filter((file) => !project.dataFiles.includes(file));
    if (!missing.length || round === MAX_ROUNDS) return answers;
    const found = missing.filter((file) => files.has(file)).map((file) => [file, new Uint8Array(files.get(file))]);
    project = { ...project, dataFiles: [...project.dataFiles, ...missing], files: { ...project.files, ...Object.fromEntries(found) } };
  }
}

const describeMesh = (mesh) => {
  if (!mesh?.indices.length) return {};
  const colors = new Set();
  for (let i = 0; i < mesh.colors.length; i += 4) colors.add(mesh.colors.subarray(i, i + 4).join(','));
  return { shape: measureMesh(mesh), colors: [...colors].sort().join(' ') };
};

function compareMeshes(a, b) {
  const [x, y] = [describeMesh(a), describeMesh(b)];
  return compareShapes(x.shape, y.shape) ?? (x.colors === y.colors ? undefined : `colours ${x.colors}, but ${y.colors}`);
}

// Mistakes in the syntax are worded in our own way. The camera is that of OpenSCAD's own window.
const IGNORED = /^(ERROR: Parser error|WARNING: (Viewall and autocenter disabled|Unable to convert \$vp))/;

// OpenSCAD's engine does not say where these are.
const WITHOUT_PLACE = /^WARNING: (PolySet|Scaling a 2D)|^ERROR: (\[manifold\]|Children of rotate_extrude\(\) may)|This polyhedron/;

function describeLog(project, log) {
  const shown = log.filter((l) => l.severity !== 'info');
  return {
    // OpenSCAD's engine writes line by line, so only the first line of an echo can be recognised.
    text: tidyLog(shown.filter((l) => !IGNORED.test(l.text)).map((l) => (l.severity === 'echo' ? l.text.split('\n')[0] : l.text))),
    places: findProblems(shown.filter((l) => !WITHOUT_PLACE.test(l.text) && (!IGNORED.test(l.text) || /Parser/.test(l.text))), project).map(
      (p) =>
        `${p.severity} ${p.file}:${p.line + 1} ${p.message.replace(/^Parser error.*/s, 'Parser error')} ` +
        `[${p.related.map((r) => `${r.file}:${r.line + 1} ${r.message}`)}]`,
    ),
  };
}

/** What a list of parameters says, without the differences that we chose, which are in doc/differences.md. */
function describeParameters(list) {
  const tidyNumbers = (text) => text.replace(/[^ ]+/g, (word) => (Number.isFinite(Number(word)) ? String(Number(Number(word).toPrecision(6))) : word));
  return list?.map(({ name, initial, group = 'Parameters', caption = '', min, max, step, maxLength, options }) => {
    const values = new Map(options?.map((option) => [tidyNumbers(String(option.value)), tidyNumbers(option.name)]));
    return JSON.stringify([name, initial, group, caption.replaceAll('//', ' ').trim(), min, max, step, maxLength, [...values]]);
  });
}

/** OpenSCAD's engine goes on after an error, and then has more to say about a model that is not shown. */
const compareMessages = (old, own, isError) => compareLogs(isError ? old.slice(0, own.length) : old, own);

export async function evaluate(model, { files, libraries }) {
  if (!setup) await start();
  const move = (file) => file.replace(/^\/models\//, '/project/');
  const moved = new Map([...files].map(([file, content]) => [move(file), content]));
  const sources = [...moved].filter(([file]) => file.endsWith('.scad')).map(([file, content]) => [file, new TextDecoder().decode(content)]);
  const common = { main: move(model), files: Object.fromEntries(sources), libraries: libraries.map((l) => move(`${l}/`)), dataFiles: [] };
  const differences = {};
  const ms = [0, 0];
  const compare = (name, difference) => {
    if (difference) differences[name] = difference;
  };
  const engines = [reference.runJob, runOwn];
  const parameters = [];
  for (const run of engines) parameters.push(describeParameters((await run(common, { kind: 'parameters' })).parameters));
  const [oldList, ownList] = parameters;
  compare('parameters', oldList && ownList ? compareLogs(oldList, ownList) : oldList === ownList ? undefined : 'only one of them has a list');
  for (const kind of ['preview', 'render']) {
    const results = [];
    for (const run of engines) results.push(await runWithFiles(run, common, moved, { kind }));
    const [old, own] = results;
    ms[0] += old.result.durationMs;
    ms[1] += own.result.durationMs;
    compare(`${kind} status`, old.result.status === own.result.status ? undefined : `${old.result.status}, but ${own.result.status}`);
    const logs = results.map(({ result }) => describeLog(common, result.log));
    const isError = own.result.status === 'error';
    compare(`${kind} messages`, compareMessages(logs[0].text, logs[1].text, isError));
    compare(`${kind} places`, compareMessages(logs[0].places, logs[1].places, isError));
    // OpenSCAD's engine does not report names without an extension.
    compare(`${kind} files`, compareLogs(...results.map(({ result }) => result.dataFiles.filter((file) => /\.\w+$/.test(file)).sort())));
    if (old.result.status === 'error') continue; // not shown
    compare(`${kind} kind`, old.result.flat === own.result.flat ? undefined : 'one is 2D');
    compare(`${kind} mesh`, compareMeshes(old.result.mesh, own.result.mesh));
    for (const part of ['highlight', 'background']) compare(`${kind} ${part}`, compareMeshes(old.overlays?.[part], own.overlays?.[part]));
    if (kind === 'preview') continue;
    const format = old.result.flat ? 'svg' : 'stl';
    const exports = [];
    for (const run of engines) exports.push((await runWithFiles(run, common, moved, { kind: 'export', format })).exported);
    const [x, y] = exports;
    compare('export error', x.error === y.error ? undefined : `${x.error}, but ${y.error}`);
    const warnings = exports.map((result) => result.warnings.filter((text) => !IGNORED.test(text)));
    compare('export warnings', compareLogs(...warnings));
    if (x.data && y.data && format === 'svg') compare('export', compareShapes(...exports.map(({ data }) => measureSvg(new TextDecoder().decode(data)))));
    else if (x.data && y.data && x.data.length !== y.data.length) compare('export', `${x.data.length} bytes, but ${y.data.length}`);
  }
  return { differences, ms };
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      corpus: { type: 'string', multiple: true, default: ['language', 'openscad'] },
      filter: { type: 'string', default: '' },
      every: { type: 'string', default: '1' },
      jobs: { type: 'string', default: String(defaultJobs) },
      timeout: { type: 'string', default: '40' },
      show: { type: 'string', default: '20' },
    },
  });
  await buildWorker();
  const report = {};
  for (const name of options.corpus) {
    const corpus = await loadCorpus(name);
    const models = corpus.models.filter((model) => model.includes(options.filter)).filter((_, i) => i % Number(options.every) === 0);
    const onProgress = (results) => {
      report[name] = results;
      fs.writeFileSync(path.join(out, 'app-report.json'), JSON.stringify(report, undefined, 1));
    };
    const limits = { jobs: Number(options.jobs), timeout: Number(options.timeout) };
    const results = await runModels({ title: 'app', engine: './app.mjs', corpus, models, ...limits, onProgress });
    const failed = models.filter((model) => results[model].failure);
    const known = models.filter((model) => !results[model].failure);
    const different = known.filter((model) => Object.keys(results[model].differences).length);
    console.log(`${name}: ${known.length - different.length} of ${known.length} the same; ${failed.length} had no answer`);
    const total = (i) => (known.reduce((sum, model) => sum + results[model].ms[i], 0) / 1000).toFixed(1);
    console.log(`  time: OpenSCAD's ${total(0)} s, ours ${total(1)} s`);
    for (const model of different.slice(0, Number(options.show))) {
      console.log(`  ${model}`);
      for (const [aspect, text] of Object.entries(results[model].differences)) console.log(`    ${aspect}: ${text.slice(0, 400)}`);
    }
    for (const model of failed) console.log(`  ${model}: ${results[model].failure}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
