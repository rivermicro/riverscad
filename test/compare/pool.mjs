// Runs many models at the same time, in processes that can be stopped.

import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './corpora.mjs';
import { fetchOpenSCAD } from './fetch-openscad.mjs';

/** Where answers and reports are kept. */
export const out = path.join(root, 'out', 'compare');
fs.mkdirSync(out, { recursive: true });

export const defaultJobs = Math.max(1, Math.min(16, Math.floor(os.availableParallelism() / 2)));

// Engine instances take memory that is only returned when their process ends.
const MODELS_PER_WORKER = 20;

// Often enough to follow a long run, and not to lose much if it is interrupted.
const PROGRESS_MS = 5000;

/** Returns what `engine` makes of each model, by model, and passes on what there is so far. */
export async function runModels({ title, engine, corpus, models, jobs, timeout, perWorker = MODELS_PER_WORKER, onProgress = () => {} }) {
  await fetchOpenSCAD();
  const queue = [...models];
  const results = {};
  const progress = setInterval(() => {
    console.log(`  ${title}: ${Object.keys(results).length} of ${models.length}`);
    onProgress(results);
  }, PROGRESS_MS);
  const runSome = async () => {
    while (queue.length) {
      const worker = fork(new URL('worker.mjs', import.meta.url), { execArgv: ['--no-warnings'], serialization: 'advanced' });
      const ask = (message) =>
        new Promise((resolve, reject) => {
          worker.removeAllListeners();
          worker.once('message', resolve);
          worker.once('error', reject);
          worker.once('exit', (code, signal) => reject(new Error(`the process ended (${signal ?? code})`)));
          worker.send(message);
        });
      await ask({ engine, corpus });
      for (let n = 0; n < perWorker && queue.length; n++) {
        const model = queue.shift();
        let timer;
        const late = new Promise((resolve) => {
          timer = setTimeout(() => resolve({ failure: 'timeout' }), timeout * 1000);
        });
        const result = ask({ model }).catch((err) => ({ failure: `crash: ${err.message}` }));
        results[model] = await Promise.race([result, late]);
        clearTimeout(timer);
        if (results[model].failure) break; // the process may be in any state
      }
      worker.removeAllListeners();
      worker.kill('SIGKILL');
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, models.length) }, runSome));
  clearInterval(progress);
  onProgress(results);
  return results;
}

// A change to any of these can change an answer.
const ANSWERS_DEPEND_ON = ['openscad.mjs', 'fetch-openscad.mjs', 'measure.mjs', 'reference/log.ts', 'reference/off.ts', '../../src/engine/log.ts'];

/** What OpenSCAD's engine makes of each model, from an earlier run if nothing has changed since. */
export async function getAnswers({ corpus, models, kind = 'reference', alsoDependOn = [], ...rest }) {
  const hash = crypto.createHash('sha256').update(`${corpus.version}`);
  for (const file of [...ANSWERS_DEPEND_ON, ...alsoDependOn]) hash.update(fs.readFileSync(new URL(file, import.meta.url)));
  const file = path.join(out, `${kind}-${corpus.name}-${hash.digest('hex').slice(0, 12)}.json`);
  const known = corpus.version && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const missing = models.filter((model) => !known[model]);
  const onProgress = (results) => {
    if (corpus.version && missing.length) fs.writeFileSync(file, JSON.stringify({ ...known, ...results }));
  };
  const results = await runModels({ title: kind, corpus, models: missing, onProgress, ...rest });
  // Written and read back, so that it is the same whether it is new or not.
  return JSON.parse(JSON.stringify({ ...known, ...results }));
}
