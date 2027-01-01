// The boundary between the extension's UI and the engine, which runs in a worker.

import type { ExportFormat, StepFaces } from './formats';

export interface Mesh {
  /** xyz per vertex. */
  positions: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  /**
   * RGBA per triangle. Alpha 0 means the source gave no colour; red is then 1 on
   * surfaces where another part was cut away, and 0 elsewhere.
   */
  colors: Uint8Array;
}

export interface SourceLocation {
  /** Absolute path in the engine's file system. */
  file: string;
  /** Counted from 1. */
  line: number;
}

export interface LogLine {
  severity: 'error' | 'warning' | 'echo' | 'info';
  text: string;
  /** Where in the source an error or warning arose, if the engine said so. */
  location?: SourceLocation;
}

export interface EngineResult {
  /**
   * - `ok`: the model was evaluated without errors.
   * - `empty`: it produced no geometry, without errors. There may still be overlays.
   * - `error`: the log says why. There is no mesh.
   */
  status: 'ok' | 'empty' | 'error';
  mesh?: Mesh;
  /** The model is two-dimensional; `mesh` is a thin slab of it, for display only. */
  flat: boolean;
  /** Overlays are still being worked out and will follow separately. */
  overlaysPending: boolean;
  /**
   * Every data file the model tried to open, with import() or surface(), found or
   * not. Names can be computed, so only running the model reveals them.
   */
  dataFiles: string[];
  log: LogLine[];
  durationMs: number;
}

/** Parts marked `#` and `%`, to be drawn over the model. */
export interface Overlays {
  highlight?: Mesh;
  background?: Mesh;
}

export type ParameterValue = number | string | boolean | number[];
export type ParameterValues = Record<string, ParameterValue>;

/** A top-level value in the main file that can be changed from outside, described by the comments around it. */
export interface Parameter {
  name: string;
  /** The value in the source. */
  initial: ParameterValue;
  caption?: string;
  group: string;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  /** The only values to choose from. */
  options?: { name: string; value: number | string }[];
}

/** A model and the files it refers to, by absolute path in the engine's file system. */
export interface Project {
  main: string;
  files: Record<string, string | Uint8Array>;
  /** Folders to search for files that are not next to the one referring to them. */
  libraries: string[];
  /** The data files that were looked for. Those that exist are in `files`. */
  dataFiles: string[];
  /** Values to use instead of those in the main file. */
  parameters?: ParameterValues;
}

/**
 * - `preview`: `$preview` is true, and `#` and `%` parts are worked out.
 * - `render`: the final model, as it would be exported.
 * - `export`: the same, as a file.
 * - `parameters`: what can be changed about the model.
 */
export type Job = { kind: 'preview' | 'render' | 'parameters' } | { kind: 'export'; format: ExportFormat; stepFaces: StepFaces };

export interface ExportResult {
  data?: Uint8Array;
  /** Why there is no data. */
  error?: string;
  warnings: string[];
  dataFiles: string[];
}

/** Starts a job in a worker that has none. */
export interface WorkerRequest {
  /** The library that combines shapes. */
  kernel: WebAssembly.Module;
  /** Font files by name. */
  fonts: Record<string, Uint8Array>;
  project: Project;
  job: Job;
}

/**
 * A worker sends one result, then the overlays if the result said they were
 * pending. For an export job it sends only `exported`, and for a parameters job
 * only `parameters`, undefined if the source has a syntax error. Before those, it can say
 * which file it is reading, or undefined once it is done with that.
 */
export type WorkerResponse =
  | { reading: string | undefined }
  | { result: EngineResult }
  | { overlays: Overlays }
  | { exported: ExportResult }
  | { parameters: Parameter[] | undefined };
