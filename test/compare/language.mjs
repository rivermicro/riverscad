// Compares what our evaluator and OpenSCAD's engine make of the language: messages and CSG.
//
//   npm run compare:language                     all models, and our own small ones
//   npm run compare:language -- --corpus bosl2   only these (language, openscad, bosl2)
//   npm run compare:language -- --filter text    only models whose path contains this
//
// This is much faster than comparing shapes as well, which `npm run compare` does.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { compareResults } from './compare.mjs';
import { loadCorpus } from './corpora.mjs';
import { defaultJobs, getAnswers, out, runModels } from './pool.mjs';

const { values: options } = parseArgs({
  options: {
    corpus: { type: 'string', multiple: true, default: ['language', 'openscad', 'bosl2'] },
    filter: { type: 'string', default: '' },
    jobs: { type: 'string', default: String(defaultJobs) },
    show: { type: 'string', default: '20' },
  },
});

await import('./own-language.mjs'); // says what is wrong with it once, and not in each process

const jobs = Number(options.jobs);
const report = {};
for (const name of options.corpus) {
  const corpus = await loadCorpus(name);
  const start = performance.now();
  const models = corpus.models.filter((model) => model.includes(options.filter));
  const common = { corpus, jobs, timeout: name === 'language' ? 8 : 30 };
  const reference = await getAnswers({ ...common, kind: 'language', engine: './language-reference.mjs', alsoDependOn: ['language-reference.mjs'], models });
  const known = models.filter((model) => !reference[model].failure).sort((a, b) => reference[b].ms - reference[a].ms);
  const own = await runModels({ ...common, title: 'own', engine: './own-language.mjs', models: known, perWorker: 1000 });
  const different = known.filter((model) => Object.keys(compareResults(reference[model], own[model])).length);
  console.log(`${name}: ${known.length - different.length} of ${known.length} the same, ${models.length - known.length} skipped`);
  const total = (results) => (known.reduce((sum, model) => sum + (results[model].ms ?? 0), 0) / 1000).toFixed(1);
  console.log(`  time: reference ${total(reference)} s, own ${total(own)} s; took ${((performance.now() - start) / 1000).toFixed(0)} s`);
  report[name] = {};
  for (const [i, model] of different.entries()) {
    const differences = compareResults(reference[model], own[model]);
    report[name][model] = { differences, reference: reference[model], own: own[model] };
    if (i < Number(options.show)) {
      console.log(`  ${model}`);
      for (const [aspect, text] of Object.entries(differences)) console.log(`    ${aspect}: ${text.slice(0, 400)}`);
    }
  }
  if (different.length) process.exitCode = 1;
}
fs.writeFileSync(path.join(out, 'language-report.json'), JSON.stringify(report, undefined, 1));
