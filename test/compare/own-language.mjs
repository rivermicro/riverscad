// What our engine makes of the language part of a model.

import path from 'node:path';
import { runModel } from '../../src/lang/model.ts';
import { parseFile } from '../../src/lang/program.ts';
import { isFont } from '../../src/text/fonts.ts';
import { writeCsg } from '../write-csg.ts';
import { appendLogLine } from './reference/log.ts';

const units = new Map();

export function run(model, { files, libraries }, specials) {
  const load = (file) => {
    const content = files.get(file);
    const known = units.get(file);
    if (known?.content === content) return known.unit;
    const unit = parseFile(file, Buffer.from(content).toString('utf8'));
    units.set(file, { content, unit });
    return unit;
  };
  const find = (name, from) =>
    [path.posix.dirname(from), ...libraries].map((dir) => path.posix.resolve(dir, name)).find((file) => files.has(file));
  const fontFiles = new Set();
  const start = performance.now();
  const result = runModel(load(model), {
    resolve: (name, from) => {
      const file = find(name, from);
      return file && load(file);
    },
    findFile: (name, from) => {
      const file = path.posix.resolve(path.posix.dirname(from), name);
      return files.has(file) ? file : undefined;
    },
    readFile: (file) => files.has(file) ? Buffer.from(files.get(file)).toString('utf8') : undefined,
    findFont: (name, from) => {
      const file = find(name, from);
      if (!file) return undefined;
      fontFiles.add(file);
      return { path: file, isFont: isFont(new Uint8Array(Buffer.from(files.get(file)))) };
    },
    specials,
    seed: 1,
  });
  return { ...result, fontFiles, ms: performance.now() - start };
}

/** As if the messages had been read from the output of OpenSCAD's engine, line by line. */
export function toLog({ problems, log }) {
  const errors = problems.map(({ file, foundAt }) => `ERROR: Parser error in file ${file.path}, line ${file.position(foundAt).line + 1}`);
  const lines = [];
  for (const text of [...errors, ...log.messages.map((message) => message.text)]) for (const line of text.split('\n')) appendLogLine(lines, line);
  return lines.filter((line) => line.severity !== 'info').map((line) => line.text);
}

export function evaluate(model, project) {
  const result = run(model, project);
  return { log: toLog(result), csg: result.nodes && writeCsg(result.nodes), ms: Math.round(result.ms) };
}
