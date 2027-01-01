import type { SourceFile, Span } from './source';

export interface Message {
  severity: 'error' | 'warning' | 'echo';
  text: string;
  /** Where it arose. Lines are counted from 1. */
  location?: { file: SourceFile; line: number };
}

/** The same message in a row is shown this many times. */
const MAX_REPEATS = 5;

/** What a model has to say for itself. */
export class Log {
  readonly messages: Message[] = [];
  /** These are only said once. */
  private readonly deprecations = new Set<string>();
  private last = '';
  private repeats = 0;

  echo(text: string): void {
    this.messages.push({ severity: 'echo', text: `ECHO: ${text}` });
  }

  /** `kind` is ERROR, TRACE, WARNING or DEPRECATED. */
  report(kind: 'ERROR' | 'TRACE' | 'WARNING' | 'DEPRECATED', message: string, place?: Span, at = place?.start): void {
    const line = place && place.file.position(at!).line + 1;
    const text = `${kind}: ${message}${place ? ` in file ${place.file.path}, line ${line}` : ''}`;
    if (kind === 'DEPRECATED') {
      if (this.deprecations.has(text)) return;
      this.deprecations.add(text);
    }
    this.repeats = text === this.last ? this.repeats + 1 : 1;
    this.last = text;
    if (this.repeats > MAX_REPEATS) return;
    const severity = kind === 'ERROR' || kind === 'TRACE' ? 'error' : 'warning';
    this.messages.push({ severity, text, location: place && { file: place.file, line: line! } });
  }
}
