// Turns the output of OpenSCAD's engine, line by line, into the messages that a preview shows.

import { parseLogLine } from '../../../src/engine/log.ts';
import type { LogLine, Project } from '../../../src/engine/protocol';

// Lines that say nothing about the model: start-up noise from running in a sandbox, what always
// follows the error that says what is wrong, and a model that assigns `$preview`, which app.mjs
// has done before on line 1.
const NOISE = /^Could not initialize localization|^Can't parse file|^WARNING: "\$preview" was assigned on line 1\b/;

export function appendLogLine(log: LogLine[], raw: string): void {
  const last = log[log.length - 1];
  const line = NOISE.test(raw) ? undefined : parseLogLine(raw);
  // The message of an assert can span lines. Its location comes at the very end.
  const unfinished = last && /^ERROR: Assertion\b/.test(last.text) && !last.location;
  if (unfinished && (!line || line.severity === 'info')) {
    log[log.length - 1] = parseLogLine(`${last.text}\n${raw}`) ?? last;
  } else if (line) {
    log.push(line);
  }
}

/** Messages about import() give the line but not the file. This looks for it, and adds it to the message. */
export function placeImports(log: LogLine[], { main, files }: Project): LogLine[] {
  const linesOf = (content: string | Uint8Array | undefined) => (typeof content === 'string' ? content.split(/\r\n|\r|\n/) : []);
  return log.map((line) => {
    const [place, number] = /, import\(\) at line (\d+)$/.exec(line.text) ?? [];
    const file = place && [main, ...Object.keys(files)].find((f) => /\bimport\b/.test(linesOf(files[f])[Number(number) - 1] ?? ''));
    return file ? parseLogLine(line.text.replace(place, ` in file ${file}, line ${number}`))! : line;
  });
}
