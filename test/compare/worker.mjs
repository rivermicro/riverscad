// Runs models one at a time in a process of its own, so that one that hangs or crashes
// can be stopped. Threads would do too, but they slow each other down a lot.

import { readFiles } from './corpora.mjs';

let filesFor;
let evaluate;

process.on('message', async ({ corpus, engine, model }) => {
  if (corpus) {
    filesFor = readFiles(corpus);
    ({ evaluate } = await import(new URL(engine, import.meta.url)));
    process.send('ready');
    return;
  }
  let result;
  try {
    result = await evaluate(model, filesFor(model));
  } catch (err) {
    result = { failure: `crash: ${err instanceof Error ? err.message : err}` };
  }
  process.send(result);
});
