// The files that a model imports, and what has been read from them.

import type { Triangulate } from '../geometry/extrude';
import { joinColored, type TriangleMesh } from '../geometry/mesh.ts';
import type { Smoothness, TreeNode } from '../lang/tree';
import { readAmf } from './amf.ts';
import type { Drawing } from './drawing';
import { readDxf } from './dxf.ts';
import { toText } from './lines.ts';
import { readObj } from './obj.ts';
import { readOff } from './off.ts';
import type { Part, Report } from './part';
import { type Image, isPng, readPng } from './png.ts';
import { readStl } from './stl.ts';
import { buildSurface, readHeights, toHeights } from './surface.ts';
import { readSvg } from './svg.ts';
import { MODEL_FILES, readThreemf } from './threemf.ts';
import { type Archive, isZip, unzip } from './zip.ts';

export type Contents = Record<string, string | Uint8Array>;
export type FileNode = TreeNode & { type: 'import' | 'surface' };

interface SourceFile {
  /** Tells contents apart. */
  id: string;
  content: string | Uint8Array;
  /** What can only be unpacked while nothing waits for it. */
  archive?: Archive;
  image?: Image;
  /** Why that did not work. */
  problem?: string;
}

const extensionOf = (path: string): string => /\.(\w+)$/.exec(path)?.[1]!.toLowerCase() ?? '';

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class Files {
  private files = new Map<string, SourceFile>();
  private readonly triangulate: Triangulate;
  /** Gets the path of a file before it is read, and undefined after that. */
  onReading?: (file: string | undefined) => void;

  constructor(triangulate: Triangulate) {
    this.triangulate = triangulate;
  }

  /** Gets the files ready that a model imports. Those that did not change are kept. */
  async prepare(nodes: TreeNode[], contents: Contents): Promise<void> {
    const wanted = new Map<string, boolean>();
    const find = (node: TreeNode) => {
      if (node.type === 'import' || node.type === 'surface') wanted.set(node.file, node.type === 'surface' || wanted.get(node.file) === true);
      node.children.forEach(find);
    };
    nodes.forEach(find);
    const files = new Map<string, SourceFile>();
    for (const [path, isSurface] of wanted) {
      const content = Object.hasOwn(contents, path) ? contents[path] : undefined;
      if (content === undefined) continue;
      const id = identify(content);
      let file = this.files.get(path);
      if (file?.id !== id) file = { id, content };
      files.set(path, file);
      if (typeof content === 'string' || file.archive || file.image || file.problem) continue;
      this.onReading?.(path);
      try {
        if (isSurface && isPng(content)) file.image = await readPng(content);
        else if (/^(3mf|amf)$/.test(extensionOf(path)) && isZip(content)) file.archive = await unzip(content, extensionOf(path) === 'amf' ? /./ : MODEL_FILES);
      } catch (err) {
        file.problem = reasonOf(err);
      }
      this.onReading?.(undefined);
    }
    this.files = files;
  }

  /** Changes when the contents of a file do. */
  idOf(path: string): string {
    return this.files.get(path)?.id ?? 'missing';
  }

  /** What is in a file with solids. Undefined if it has flat shapes, or if there is no such file. */
  readSolids({ file: path, options }: FileNode, report: Report): Part[] | undefined {
    const file = this.files.get(path);
    const extension = extensionOf(path);
    const reader = SOLIDS[extension];
    if (!reader) {
      if (extension in FLAT) return undefined;
      report('ERROR', `Unsupported file format while trying to import file '${path}'`);
      return [];
    }
    if (extension === 'amf') report('DEPRECATED', 'AMF import is deprecated. Please use 3MF instead.');
    if (!file) {
      report('WARNING', `Can't open import file '${path}'`);
      return [];
    }
    let parts: Part[];
    try {
      if (file.problem) throw new Error(file.problem);
      parts = reader(file, path, report, this.triangulate).map(({ mesh, colors }) => joinColored(mesh, colors));
    } catch (err) {
      report('WARNING', `Failed to parse file '${path}': ${reasonOf(err)}`);
      return [];
    }
    parts = parts.filter(({ mesh }) => mesh.points.every(Number.isFinite) || void report('ERROR', `There are points at infinity in '${path}'`));
    return toOptions(options).center === true ? center(parts) : parts;
  }

  /** What is in a file with flat shapes. */
  readDrawings({ file: path, options, smoothness }: FileNode, report: Report): Drawing[] {
    const file = this.files.get(path);
    if (!file) {
      report('WARNING', `Can't open import file '${path}'`);
      return [];
    }
    const reader = FLAT[extensionOf(path)]!;
    try {
      return reader(toText(file.content), { ...toOptions(options), path, smoothness: smoothness! }, (message) => report('WARNING', message));
    } catch (err) {
      report('WARNING', `Failed to parse file '${path}': ${reasonOf(err)}`);
      return [];
    }
  }

  readSurface({ file: path, options }: FileNode, report: Report): TriangleMesh | undefined {
    const file = this.files.get(path);
    if (!file) {
      report('WARNING', `The file '${path}' couldn't be opened.`);
      return undefined;
    }
    if (file.problem) {
      report('WARNING', `Can't read PNG image '${path}': ${file.problem}`);
      return undefined;
    }
    const { center, invert } = toOptions(options);
    try {
      return buildSurface(file.image ? toHeights(file.image, invert === true) : readHeights(toText(file.content)), center === true);
    } catch (err) {
      report('WARNING', `Illegal value in '${path}': ${reasonOf(err)}`);
      return undefined;
    }
  }
}

const SOLIDS: Record<string, (file: SourceFile, path: string, report: Report, triangulate: Triangulate) => Part[]> = {
  stl: ({ content }, path, report) => readStl(typeof content === 'string' ? new TextEncoder().encode(content) : content, path, report),
  off: ({ content }, path, report, triangulate) => readOff(toText(content), path, report, triangulate),
  obj: ({ content }, path, report, triangulate) => readObj(toText(content), path, report, triangulate),
  amf: ({ content, archive }, _path, _report, triangulate) => readAmf(toText(archive ? pickAmf(archive) : content), triangulate),
  '3mf': ({ archive }, _path, _report, triangulate) => {
    if (!archive) throw new Error('not a zip archive');
    return readThreemf(archive, triangulate);
  },
};

// The options are checked where the tree is made.
type FlatOptions = Parameters<typeof readSvg>[1] & Parameters<typeof readDxf>[1];
const FLAT: Record<string, (text: string, options: FlatOptions, warn: (message: string) => void) => Drawing[]> = { svg: readSvg, dxf: readDxf };

const toOptions = (options: FileNode['options']) => Object.fromEntries(options) as unknown as FlatOptions & { center: boolean; invert?: boolean; smoothness: Smoothness };

function pickAmf(archive: Archive): Uint8Array {
  const [first] = [...archive.entries()].sort(([a], [b]) => Number(/\.amf$/i.test(b)) - Number(/\.amf$/i.test(a)));
  if (!first) throw new Error('the zip archive is empty');
  return first[1];
}

/** Moves the middle of the box around all points to the origin. */
function center(parts: Part[]): Part[] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const { points } of parts.map(({ mesh }) => mesh)) {
    for (let i = 0; i < points.length; i++) {
      min[i % 3] = Math.min(min[i % 3]!, points[i]!);
      max[i % 3] = Math.max(max[i % 3]!, points[i]!);
    }
  }
  const middle = min.map((value, k) => (value + max[k]!) / 2);
  return parts.map(({ mesh, colors }) => ({ mesh: { ...mesh, points: mesh.points.map((value, i) => value - middle[i % 3]!) }, colors }));
}

/** A hash of 64 bits, and the size. */
export function identify(content: string | Uint8Array): string {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  let [a, b] = [0x243f6a88, 0x85a308d3];
  const mix = (word: number) => {
    a = Math.imul(a ^ word, 0x9e3779b1);
    a ^= a >>> 15;
    b = Math.imul((b << 7) ^ (b >>> 25) ^ word, 0x85ebca6b);
  };
  const whole = bytes.length & ~3;
  const aligned = bytes.byteOffset % 4 ? bytes.slice() : bytes;
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, whole / 4);
  for (let i = 0; i < words.length; i++) mix(words[i]!);
  for (let i = whole; i < bytes.length; i++) mix(bytes[i]!);
  return [bytes.length, a, b].map((part) => (part >>> 0).toString(36)).join('.');
}
