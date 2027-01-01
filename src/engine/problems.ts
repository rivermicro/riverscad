import type { LogLine, Project, SourceLocation } from './protocol';

/** A position in one line of a source file, counted from 0. */
export interface SourceRange {
  file: string;
  line: number;
  start: number;
  end: number;
}

export interface Problem extends SourceRange {
  severity: 'error' | 'warning';
  message: string;
  /** How the model got there, innermost first. */
  related: (SourceRange & { message: string })[];
}

const isLibrary = (file: string) => file.startsWith('/libraries/');

/** Works out from a run's log where in the source each error and warning belongs. */
export function findProblems(log: LogLine[], project: Project): Problem[] {
  const problems = new Map<string, Problem>();
  for (let i = 0; i < log.length; i++) {
    const { severity, text, location } = log[i];
    if (severity !== 'error' && severity !== 'warning') continue;
    const message = toMessage(text);
    const places = [{ message, location }];
    while (log[i + 1]?.text.startsWith('TRACE:')) {
      const trace = log[++i];
      places.push({ message: toMessage(trace.text), location: trace.location });
    }
    const known = places.filter((p): p is { message: string; location: SourceLocation } => !!p.location);

    // An error inside a library is usually about the call to it, so show it there.
    const own = known.find((p) => !isLibrary(p.location.file));
    const at = (known[0] && isLibrary(known[0].location.file) && own) || known[0];
    const range = at ? toRange(at.location, project, message) : { file: project.main, line: 0, start: 0, end: 0 };

    // A loop can repeat the same warning any number of times.
    const key = JSON.stringify([range.file, range.line, message]);
    if (problems.has(key)) continue;
    const seen = new Set([`${range.file}:${range.line}`]);
    const related = known.flatMap((p) => {
      const place = toRange(p.location, project, p.message);
      const id = `${place.file}:${place.line}`;
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ ...place, message: p.message }];
    });
    problems.set(key, { ...range, severity, message, related });
  }
  return [...problems.values()];
}

/** The text without what the editor shows in other ways. */
function toMessage(text: string): string {
  return text
    .replace(/^(ERROR|WARNING|DEPRECATED|TRACE): /, '')
    .replace(/^([\s\S]*) in file .+, line \d+$/, '$1')
    // Libraries like to start on a new line, but the Problems panel shows the first one.
    .replace(/ failed: "\s+/, ' failed: "');
}

const linesOf = (content: string | Uint8Array | undefined) =>
  typeof content === 'string' ? content.split(/\r\n|\r|\n/) : [];

/** Covers the name the message is about if it is on that line, or else the whole line. */
function toRange({ file, line }: SourceLocation, { files }: Project, message: string): SourceRange {
  const lines = linesOf(files[file]);
  let index = line - 1;
  // An error at the end of the file is reported some lines after it.
  if (index >= lines.length) {
    index = lines.length - 1;
    while (index > 0 && !lines[index].trim()) index--;
  }
  index = Math.max(index, 0);
  const text = lines[index] ?? '';
  const name = /\b(?:unknown \w+|file|library) ['"](.+?)['"]/.exec(message)?.[1];
  if (name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const found = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).exec(text);
    if (found) return { file, line: index, start: found.index, end: found.index + name.length };
  }
  return { file, line: index, start: text.length - text.trimStart().length, end: text.trimEnd().length };
}
