import { normalize } from './paths.ts';
import type { LogLine } from './protocol';

// Files are shown relative to the folders sources.ts puts them in, since those
// exist only inside the engine.
const FILE = /\/(?:project|libraries\/\d+)\/(.+?)(?=['"]|, line |$)/g;

export function parseLogLine(raw: string): LogLine | undefined {
  const text = raw.startsWith('ECHO:') ? raw : raw.replace(FILE, (_, file: string) => normalize(file));
  if (!text.trim()) return undefined;
  const place = /^[\s\S]* in file (\/.+), line (\d+)$/.exec(raw);
  const location = place ? { file: normalize(place[1]), line: Number(place[2]) } : undefined;
  if (/^(ERROR|TRACE)\b/.test(text)) return { severity: 'error', text, location };
  if (/^(WARNING|DEPRECATED)\b/.test(text)) return { severity: 'warning', text, location };
  if (text.startsWith('ECHO:')) return { severity: 'echo', text };
  return { severity: 'info', text };
}
