// Compares how our parser and OpenSCAD's engine understand files.
//
//   npm run compare:parser                   all files, and 3 variants of each with random mistakes
//   npm run compare:parser -- --variants 20  more variants
//   npm run compare:parser -- --filter text  only files whose path contains this
//
// Both must accept the same files, and get the same syntax tree from them. For the
// others, they must agree on the line of the first mistake.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { tokenize } from '../../src/lang/lexer.ts';
import { link, parseFile } from '../../src/lang/program.ts';
import { corpusNames, loadCorpus, readFiles } from './corpora.mjs';
import { variantOf } from './mutate.mjs';
import { defaultJobs, getAnswers, out } from './pool.mjs';
import { printTree } from './print-tree.mjs';

const { values: options } = parseArgs({
  options: {
    corpus: { type: 'string', multiple: true, default: corpusNames },
    filter: { type: 'string', default: '' },
    variants: { type: 'string', default: '3' },
    jobs: { type: 'string', default: String(defaultJobs) },
  },
});

/** These all include the same library, and would take most of the time. */
const isTest = (file) => file.startsWith('/models/BOSL2/tests/');

const units = new Map();

/** Where the unexpected token ends. A string can have several lines, and OpenSCAD reports the last one. */
function lastLineAt({ file, foundAt }) {
  const { end } = tokenize(file).tokens.find((token) => token.start >= foundAt);
  return file.position(end).line + 1;
}

/** What our parser makes of a file, in the same form as openscad-tree.mjs. */
function understand(name, { files, libraries }) {
  const read = (file) => Buffer.from(files.get(file)).toString('utf8');
  const { model, source } = variantOf(name, read);
  const load = (file) => {
    if (!units.has(file)) units.set(file, parseFile(file, read(file)));
    return units.get(file);
  };
  const resolve = (reference, from) => {
    if (model !== name) return undefined;
    const places = [path.posix.dirname(from), ...libraries].map((dir) => path.posix.resolve(dir, reference));
    const file = places.find((place) => files.has(place));
    return file && load(file);
  };

  const problems = [];
  const warnings = new Set();
  const warned = new Set();
  const addWarnings = (unit) => {
    if (warned.has(unit)) return;
    warned.add(unit);
    for (const { message, file, start } of unit.warnings) warnings.add(`${message} at ${file.path}:${file.position(start).line + 1}`);
    for (const { type, text } of unit.tokens) {
      const other = (type === 'use' || type === 'include') && resolve(text, unit.file.path);
      if (other) addWarnings(other);
    }
  };
  const seen = new Set();
  const visit = (unit) => {
    if (seen.has(unit.file.path)) return undefined;
    seen.add(unit.file.path);
    const program = link(unit, resolve);
    for (const { path: used, kind, file } of program.statements) {
      const other = kind === 'use' && resolve(used, file.path);
      if (other) visit(other);
    }
    const [first] = program.problems;
    if (first) {
      const { file, foundAt, message } = first;
      const atEnd = !file.text.slice(foundAt).trim() || message.includes('never closed');
      problems.push({ file: file.path, line: file.position(foundAt).line + 1, lastLine: lastLineAt(first), atEnd, message });
    }
    return program;
  };
  const unit = parseFile(model, source);
  const program = visit(unit);
  addWarnings(unit);
  return { problems, warnings, tree: program.problems.length ? undefined : printTree(program.statements) };
}

/** Says what is different, if anything. */
function compare(reference, own) {
  const errors = reference.messages.filter((message) => message.error && /syntax error/.test(message.text));
  if (reference.tree === undefined && own.tree !== undefined) return `should be rejected, at ${JSON.stringify(errors)}`;
  if (reference.tree !== undefined && own.tree === undefined) return `should be accepted, but: ${JSON.stringify(own.problems)}`;
  if (reference.tree !== own.tree) {
    let at = 0;
    while (reference.tree[at] === own.tree[at]) at++;
    return `tree: expected ${reference.tree.slice(Math.max(0, at - 30), at + 50)}\n          but got ${own.tree.slice(Math.max(0, at - 30), at + 50)}`;
  }
  const lineOf = ({ file, line }) => `${file}:${line}`;
  if (errors.length !== own.problems.length) return `expected errors at ${errors.map(lineOf)}, got ${own.problems.map(lineOf)}`;
  for (const error of errors) {
    // OpenSCAD counts a few lines too many at the end of a file.
    const match = own.problems.find((problem) => problem.file === error.file && (problem.atEnd ? error.line >= problem.line : error.line >= problem.line && error.line <= problem.lastLine));
    if (!match) return `expected an error at ${lineOf(error)}, got ${own.problems.map((problem) => `${lineOf(problem)} ${problem.message}`)}`;
  }
  // After a mistake, OpenSCAD reads no further.
  if (errors.length) return undefined;
  const expected = new Set(reference.messages.map((message) => `${message.text} at ${lineOf(message)}`));
  const wrong = [...expected.symmetricDifference(own.warnings)];
  return wrong.length ? `only one of them warns: ${wrong.join('; ')}` : undefined;
}

const report = {};
for (const corpusName of options.corpus) {
  const corpus = await loadCorpus(corpusName);
  const start = performance.now();
  const filesFor = readFiles(corpus);
  const names = new Set([...corpus.models, ...filesFor('').files.keys()].filter((file) => file.endsWith('.scad') && file.includes(options.filter)).map((file) => (isTest(file) ? `${file}~0` : file)));
  const variants = [...names].flatMap((name) => Array.from({ length: Number(options.variants) }, (_, i) => `${name.replace('~0', '')}~${i + 1}`));
  const models = [...names, ...variants];
  console.log(`${corpusName}: ${names.size} files${variants.length ? ` and ${variants.length} variants` : ''}`);

  const reference = await getAnswers({
    kind: 'tree',
    engine: './openscad-tree.mjs',
    alsoDependOn: ['openscad-tree.mjs', 'print-tree.mjs', 'mutate.mjs', '../../src/lang/lexer.ts'],
    corpus,
    models,
    jobs: Number(options.jobs),
    timeout: 10,
    perWorker: 100,
  });
  const ownStart = performance.now();
  const rejected = { files: 0, variants: 0 };
  const different = {};
  const skipped = [];
  for (const model of models) {
    const own = understand(model, filesFor(model));
    if (reference[model].failure) {
      skipped.push(model);
      continue;
    }
    const difference = compare(reference[model], own);
    if (difference) different[model] = difference;
    else if (own.tree === undefined) rejected[/~[1-9]/.test(model) ? 'variants' : 'files']++;
  }
  const ownSeconds = (performance.now() - ownStart) / 1000;
  const count = Object.keys(different).length;
  console.log(`  ${models.length - skipped.length - count} of ${models.length - skipped.length} the same; both reject ${rejected.files} files and ${rejected.variants} variants`);
  if (skipped.length) console.log(`  skipped, as the engine fails on them: ${skipped.join(', ')}`);
  for (const [model, difference] of Object.entries(different).slice(0, 30)) console.log(`  ${model}\n    ${difference.slice(0, 400)}`);
  if (count > 30) console.log(`  ... and ${count - 30} more, see the report`);
  if (count) process.exitCode = 1;
  console.log(`  took ${((performance.now() - start) / 1000).toFixed(0)} s, of which our parser ${ownSeconds.toFixed(1)} s`);
  report[corpusName] = different;
}
fs.writeFileSync(path.join(out, `parser-report-${options.corpus.join('-')}.json`), JSON.stringify(report, undefined, 1));
