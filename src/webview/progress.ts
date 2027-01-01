// How far a run is. The library that builds the shapes cannot tell, and most of the work can be in
// its last step, so this goes by how long the last run of the same kind took.

import type { ExportFormat } from '../engine/formats';

export interface Progress {
  /** From 0 to 99. Undefined if there is nothing to go by. */
  percent?: number;
  /** For people. Empty if there is nothing worth saying yet. */
  text: string;
}

/** Runs that take less than this are over before a number helps. */
const WORTH_SHOWING_MS = 1000;

/** Always as wide, so that what is next to it in the status bar stays in its place. */
const FIGURE_SPACE = '\u2007';

export function toProgress(elapsedMs: number, expectedMs: number | undefined): Progress {
  const isKnown = expectedMs !== undefined && expectedMs >= WORTH_SHOWING_MS;
  if (isKnown && elapsedMs < expectedMs) {
    const percent = Math.min(99, Math.floor((elapsedMs / expectedMs) * 100));
    return { percent, text: `${String(percent).padStart(2, FIGURE_SPACE)}%` };
  }
  // It takes longer than the last time, or there was none. The time is all that is certain.
  return { text: elapsedMs < WORTH_SHOWING_MS ? '' : `${Math.floor(elapsedMs / 1000)} s` };
}

/**
 * The kinds of runs. A new worker has to build everything, and others only what has changed.
 * Some formats take much longer to write than others.
 */
export type RunKind = 'preview' | 'render' | 'preview-new' | 'render-new' | `export-${ExportFormat}`;

/** How long the last run of each kind took, in milliseconds. */
export type Durations = Partial<Record<RunKind, number>>;

/** An export renders the model in a new worker. */
export const expectedFor = (kind: RunKind, durations: Durations): number | undefined =>
  durations[kind] ?? (kind.startsWith('export') ? durations['render-new'] : undefined);

const TICK_MS = 200;

/** Calls back while something runs, each time there is something else to say. Returns how to stop it. */
export function watchProgress(expectedMs: number | undefined, onChange: (progress: Progress) => void): () => void {
  const start = performance.now();
  let last = '';
  const timer = setInterval(() => {
    const progress = toProgress(performance.now() - start, expectedMs);
    if (progress.text === last) return;
    last = progress.text;
    onChange(progress);
  }, TICK_MS);
  return () => clearInterval(timer);
}
