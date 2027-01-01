// Runs the same models through two engines and reports where they differ.
//
//   npm run compare                          all models
//   npm run compare -- --corpus bosl2        only these (openscad, bosl2)
//   npm run compare -- --filter text         only models whose path contains this
//   npm run compare -- --models DIR --library DIR
//                                            your own models, and where their libraries are
//   npm run compare -- --self-test           check that differences do get noticed
//   npm run compare -- --candidate ./own-exports.mjs
//                                            also let OpenSCAD read our exported files
//
// The reference is OpenSCAD's engine. Its answers are kept in out/compare/, as is the full
// report. Models that it crashes on, or does not finish in time, are skipped.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { corpusNames, loadCorpus, ownModels } from './corpora.mjs';
import { compareResults } from './compare.mjs';
import { defaultJobs, getAnswers, out, runModels } from './pool.mjs';
import { tamperings } from './tamper.mjs';

const { values: options } = parseArgs({
  options: {
    corpus: { type: 'string', multiple: true, default: corpusNames },
    filter: { type: 'string', default: '' },
    models: { type: 'string' },
    library: { type: 'string', multiple: true, default: [] },
    candidate: { type: 'string', default: './own-geometry.mjs' },
    jobs: { type: 'string', default: String(defaultJobs) },
    timeout: { type: 'string', default: '30' },
    'self-test': { type: 'boolean', default: false },
  },
});
const REFERENCE = './openscad.mjs';

const getReference = (corpus, models) =>
  getAnswers({ engine: REFERENCE, corpus, models, jobs: Number(options.jobs), timeout: Number(options.timeout) });

function selfTest(models, reference) {
  for (const [name, tamper] of Object.entries(tamperings)) {
    const missed = [];
    let tried = 0;
    for (const model of models) {
      const tampered = !reference[model].failure && tamper(structuredClone(reference[model]));
      if (!tampered) continue; // nothing of that kind in this model
      tried++;
      if (!Object.keys(compareResults(reference[model], tampered)).length) missed.push(model);
    }
    console.log(`  ${name}: noticed in ${tried - missed.length} of ${tried} models`);
    for (const model of missed.slice(0, 5)) console.log(`    missed in ${model}`);
    if (missed.length || !tried) process.exitCode = 1;
  }
}

/** Why a model says nothing about the candidate, if so. */
const whySkipped = (model, reference) =>
  reference[model].failure && `no reference: ${reference[model].failure}`;

/** The models to run, the slowest first, so that none is left running alone at the end. */
function toRun(models, reference) {
  const time = (model) => reference[model].ms.total;
  return models.filter((model) => !whySkipped(model, reference)).sort((a, b) => time(b) - time(a));
}

function report(models, reference, candidate) {
  const rows = models.map((model) => {
    const skipped = whySkipped(model, reference);
    if (skipped) return { model, skipped };
    if (candidate[model].left) return { model, skipped: 'the candidate leaves this to the reference' };
    const differences = compareResults(reference[model], candidate[model]);
    return { model, differences, ms: { reference: reference[model].ms, candidate: candidate[model].ms } };
  });
  const compared = rows.filter((row) => !row.skipped);
  const different = compared.filter((row) => Object.keys(row.differences).length);
  console.log(`  ${compared.length - different.length} of ${compared.length} the same, ${rows.length - compared.length} skipped`);
  const time = (engine) => compared.reduce((sum, row) => sum + (row.ms[engine]?.total ?? 0), 0) / 1000;
  console.log(`  time: reference ${time('reference').toFixed(1)} s, candidate ${time('candidate').toFixed(1)} s`);
  for (const { model, differences } of different.slice(0, 20)) {
    console.log(`  ${model}`);
    for (const [aspect, text] of Object.entries(differences)) console.log(`    ${aspect}: ${text.slice(0, 300)}`);
  }
  if (different.length > 20) console.log(`  ... and ${different.length - 20} more, see the report`);
  if (different.length) process.exitCode = 1;
  return rows;
}

async function getCorpora() {
  if (!options.models) return Promise.all(options.corpus.map(loadCorpus));
  return [ownModels(path.resolve(options.models), options.library.map((dir) => path.resolve(dir)))];
}

const corpora = await getCorpora().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
const full = {};
for (const corpus of corpora) {
  const models = corpus.models.filter((model) => model.includes(options.filter));
  console.log(`${corpus.name}: ${models.length} models`);
  const start = performance.now();
  const reference = await getReference(corpus, models);
  if (options['self-test']) selfTest(models, reference);
  else {
    const candidate = await runModels({
      title: 'candidate',
      engine: options.candidate,
      corpus,
      models: toRun(models, reference),
      jobs: Number(options.jobs),
      timeout: Number(options.timeout),
    });
    full[corpus.name] = report(models, reference, candidate);
  }
  console.log(`  took ${((performance.now() - start) / 1000).toFixed(0)} s`);
}
if (!options['self-test']) fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(full, undefined, 1));
