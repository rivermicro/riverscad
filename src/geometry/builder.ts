// Builds the shape tree: turns what the language half made into a mesh.

import { describe } from './describe.ts';
import { extrudeAround, extrudeLinear } from './extrude.ts';
import { type Kernel, type Operation, type Solid, sortByTag, type Tag } from './kernel.ts';
import { findMarkedParts } from './marks.ts';
import { boundsOf, isEmptyMesh, isFlattening, joinMeshes, transformMesh, type TriangleMesh } from './mesh.ts';
import { addSolids, listPoints } from './minkowski.ts';
import { addOutlines, boundsOfOutlines, type Join, offsetOutlines, type Outline, signedArea } from './outlines.ts';
import { toTriangles } from './polyhedron.ts';
import { circle, countFragments, cube, cylinder, isSize, sphere, square } from './shapes.ts';
import type { Matrix, TreeNode, Vector3 } from '../lang/tree';
import type { Span } from '../lang/source';
import type { Drawing } from '../import/drawing';
import type { FileNode, Files } from '../import/files';
import type { Report as FileReport } from '../import/part';
import type { FontLibrary } from '../text/fonts';
import { drawText, type TextOptions } from '../text/layout.ts';

/** A mesh that is taken as it is, until something has to be combined with it. */
interface Loose {
  kind: 'mesh';
  mesh: TriangleMesh;
  tag: Tag;
  solid?: Solid;
  /** Only for shapes that may not make a proper solid. */
  check?: Check;
}
/** Whether a shape makes a proper solid is found out when it is combined with others, as it does not matter before. */
interface Check {
  /** What to call it. */
  name: string;
  source: Span;
  flaw?: 'open' | 'mended';
  isReported: boolean;
}
interface Flat {
  kind: 'flat';
  outlines: Outline[];
  /** Shapes that are to be united, none of them empty. Unions of unions are quicker in one go. */
  parts: Outline[][];
}
/**
 * Something that has been combined. It is never empty: if the library moves an empty solid and unites
 * it with another, then what is cut off from that later stays (as of version 4.0.0).
 */
interface Compact {
  kind: 'solid';
  solid: Solid;
}
type Built = Loose | Compact | Flat;
type Volume = Exclude<Built, Flat>;
/** The results of the children of a node, and where they are in the source. */
type Parts = { built: Built | undefined; source: Span }[];
type Shapes = (Built | undefined)[];

/** How the surfaces of a part are to look. */
interface Look {
  /** Red, green, blue and alpha, from 0 to 255. */
  color?: number[];
  /** Whether this is being cut away from something. */
  isCut: boolean;
}

interface Entry {
  built: Built | undefined;
  id: number;
  lastRun: number;
  children: Entry[];
  hasMessages: boolean;
}

export interface BuiltMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** As in protocol.ts. */
  colors: Uint8Array;
}

export interface Model {
  mesh?: BuiltMesh;
  /** The places of the points of the mesh, more exact than those in it. Only for solids. */
  points?: Float64Array;
  isFlat: boolean;
  /** Only there for flat models, whose mesh is a thin slab. */
  outlines?: Outline[];
}

/** The parts marked `#` and `%`, on their own. */
export interface Marked {
  highlight?: BuiltMesh;
  background?: BuiltMesh;
}

export interface Report {
  (kind: 'WARNING' | 'ERROR' | 'DEPRECATED', message: string, place?: Span): void;
}

/** Results that were not needed for this many runs are forgotten. Previews and renders differ, so it takes a few. */
const RUNS_TO_KEEP = 4;

/** Thickness given to flat models so that they can be shown in the 3D view. */
const SLAB = 0.01;

const PLAIN: Look = { isCut: false };

/** The result has no colours of its children. */
const LOSES_COLORS = new Set<TreeNode['type']>(['hull', 'minkowski', 'fill', 'offset', 'projection', 'linear_extrude', 'rotate_extrude']);

/** What a model needs apart from its tree. */
export interface Supplies {
  files: Files;
  fonts: FontLibrary;
  /** Changes when there are other fonts. */
  fontsId: string;
}

export class Builder {
  private readonly kernel: Kernel;
  private supplies!: Supplies;
  private entries = new Map<string, Entry>();
  private nextId = 1;
  private run = 0;
  private report: Report = () => {};
  private messageCount = 0;
  private readonly tags = new Map<string, Tag>();
  private readonly looks = new Map<Tag, Look>();

  constructor(kernel: Kernel) {
    this.kernel = kernel;
  }

  /** Builds a model. Parts that are the same as in one of the last few models are not built again. */
  build(nodes: TreeNode[], supplies: Supplies, report: Report): Model {
    this.run++;
    this.supplies = supplies;
    this.report = (...message) => {
      this.messageCount++;
      report(...message);
    };
    const model = this.show(nodes);
    this.forget();
    return model;
  }

  buildMarked(nodes: TreeNode[]): Marked {
    // What is wrong with them has been said already, or does not matter as they are not part of the model.
    this.report = () => {};
    const { highlight, background } = findMarkedParts(nodes);
    const meshes = { highlight: this.show(highlight).mesh, background: this.show(background).mesh };
    this.forget();
    return meshes;
  }

  private show(nodes: TreeNode[]): Model {
    const built = this.unite(withoutBackground(nodes).map((node) => ({ built: this.buildNode(node, PLAIN).built, source: node.source })));
    if (built?.kind !== 'flat') {
      const shown = built && this.toShow(built);
      return { mesh: shown?.mesh, points: shown?.points, isFlat: false };
    }
    if (!built.parts.length) return { isFlat: false };
    // Nothing new to say about what has been built already.
    this.report = () => {};
    const slabs = this.separateColors(nodes).map(({ outlines, look }) => this.toShow(this.toSlab(outlines, look))?.mesh);
    return { mesh: joinShown(slabs.filter((mesh) => mesh !== undefined)), isFlat: true, outlines: built.outlines };
  }

  /** A flat model has no colours, so this finds out which part of it has which. Later ones cover earlier ones. */
  private separateColors(nodes: TreeNode[]): { outlines: Outline[]; look: Look }[] {
    const byColor = new Map<Tag, { shapes: Flat[]; look: Look }>();
    for (const { shape, look } of this.listPieces(nodes, PLAIN)) {
      const tag = this.tagFor(look);
      const known = byColor.get(tag);
      if (known) known.shapes.push(shape);
      else byColor.set(tag, { shapes: [shape], look });
    }
    const covered: Outline[][] = [];
    return [...byColor.values()].reverse().map(({ shapes, look }) => {
      const { outlines } = this.flatUnion(shapes);
      const visible = covered.length ? this.kernel.combineFlat('difference', [outlines, ...covered]) : outlines;
      covered.push(outlines);
      return { outlines: visible, look };
    });
  }

  private listPieces(nodes: TreeNode[], outer: Look): { shape: Flat; look: Look }[] {
    return withoutBackground(nodes).flatMap((node) => {
      const look = this.lookOf(node, outer);
      const inside = withoutBackground(node.children);
      const change = (edit: (shape: Flat) => Built | undefined, children = inside) =>
        this.listPieces(children, look).flatMap((piece) => {
          const shape = edit(piece.shape);
          return shape?.kind === 'flat' && shape.parts.length ? [{ ...piece, shape }] : [];
        });
      switch (node.type) {
        case 'group':
        case 'union':
        case 'color':
        case 'render':
          return change((shape) => shape);
        case 'multmatrix':
          return change((shape) => this.transform(shape, node.matrix, node.source));
        case 'difference':
        case 'intersection': {
          const { type } = node;
          // What is left has the colours of the first one.
          const rest = inside.slice(1).map((child) => this.buildNode(child, look).built);
          const others = rest.filter((shape): shape is Flat => shape?.kind === 'flat').map(({ outlines }) => outlines);
          return change((shape) => this.flat(this.kernel.combineFlat(type, [shape.outlines, ...others])), inside.slice(0, 1));
        }
        default: {
          const { built } = this.buildNode(node, outer);
          return built?.kind === 'flat' && built.parts.length ? [{ shape: built, look }] : [];
        }
      }
    });
  }

  private forget(): void {
    const kept = new Set<unknown>();
    for (const [key, { lastRun, built, hasMessages }] of this.entries) {
      // Messages name a line, which may be another one the next time.
      const isTold = hasMessages || (built?.kind === 'mesh' && !!built.check?.flaw);
      if (isTold || lastRun <= this.run - RUNS_TO_KEEP) this.entries.delete(key);
      else if (built && built.kind !== 'flat') kept.add(built.solid);
    }
    this.kernel.free(kept);
  }

  // ---- The tree

  private buildNode(node: TreeNode, outer: Look): Entry {
    const messagesBefore = this.messageCount;
    const look = this.lookOf(node, outer);
    const inner = LOSES_COLORS.has(node.type) ? PLAIN : look;
    const isCutter = (i: number) => node.type === 'difference' && i > 0;
    const inside = withoutBackground(node.children);
    const children = inside.map((child, i) => this.buildNode(child, isCutter(i) ? { ...inner, isCut: true } : inner));
    // Shapes that only differ in their place in the source are the same.
    const key = `${describe(node)}|${this.contentsOf(node)}|${this.tagFor(look)}|${children.map(({ id }) => id).join()}`;
    const known = this.entries.get(key);
    // What was left out is said each time.
    if (known && (known.built || !known.hasMessages)) {
      this.touch(known);
      // It can be in another line by now. What was made of it has the same check.
      if (known.built?.kind === 'mesh' && known.built.check && !children.length) known.built.check.source = node.source;
      return known;
    }
    const built = this.make(node, children.map(({ built }, i) => ({ built, source: inside[i]!.source })), look);
    const hasMessages = this.messageCount > messagesBefore || children.some((child) => child.hasMessages);
    const entry: Entry = { built, id: this.nextId++, lastRun: this.run, children, hasMessages };
    this.entries.set(key, entry);
    return entry;
  }

  /** Files and fonts can change while their names stay the same. */
  private contentsOf(node: TreeNode): string {
    if (node.type === 'import' || node.type === 'surface') return this.supplies.files.idOf(node.file);
    return node.type === 'text' ? this.supplies.fontsId : '';
  }

  private touch(entry: Entry): void {
    if (entry.lastRun === this.run) return;
    entry.lastRun = this.run;
    for (const child of entry.children) this.touch(child);
  }

  private make(node: TreeNode, children: Parts, look: Look): Built | undefined {
    const { source } = node;
    switch (node.type) {
      case 'group':
      case 'union':
      case 'color':
      case 'render':
        return this.unite(children);
      case 'multmatrix':
        return this.transform(this.unite(children), node.matrix, source);
      case 'difference':
      case 'intersection':
        return this.combine(node.type, children);
      case 'hull':
        return this.hull(children, look);
      case 'minkowski':
        return this.minkowski(children, look);
      case 'fill':
        return this.fill(children);
      case 'resize':
        return this.resize(this.unite(children), node.size, node.auto, source);
      case 'offset': {
        const distance = node.delta ?? node.radius!;
        const join: Join =
          node.delta === undefined
            ? { type: 'round', fragments: countFragments(distance, node.smoothness) }
            : { type: node.chamfer ? 'chamfer' : 'sharp' };
        const shape = this.uniteFlat(children);
        if (!shape || distance === 0 || !shape.outlines.length || !Number.isFinite(distance)) return shape;
        return this.flat(this.kernel.unite(offsetOutlines(shape.outlines, distance, join)));
      }
      case 'projection':
        return this.project(children, node.cut);
      case 'linear_extrude': {
        const shape = this.uniteFlat(children);
        if (!shape?.outlines.length) return undefined;
        if (!(node.height > 0)) return this.loose(NOTHING, look);
        return this.loose(extrudeLinear(shape.outlines, node, this.kernel.triangulate), look);
      }
      case 'rotate_extrude': {
        const shape = this.uniteFlat(children);
        if (!shape?.outlines.length) return undefined;
        if (node.angle === 0) return this.loose(NOTHING, look);
        const mesh = extrudeAround(shape.outlines, node.angle, node.start, node.smoothness, this.kernel.triangulate);
        if (!mesh) {
          const { min, max } = boundsOfOutlines(shape.outlines);
          const range = `[${min[0].toFixed(2)} : ${max[0].toFixed(2)}]`;
          this.report('ERROR', `Children of rotate_extrude() may not lie across the Y axis (Range of X coords for all children ${range})`, source);
        }
        return this.loose(mesh ?? NOTHING, look);
      }
      case 'cube':
        return this.loose(isSize(...node.size) ? cube(node.size, node.center) : NOTHING, look);
      case 'sphere':
        return this.loose(isSize(node.radius) ? sphere(node.radius, node.smoothness) : NOTHING, look);
      case 'cylinder': {
        const { height, bottom, top } = node;
        const isFine = isSize(height, bottom + top) && bottom >= 0 && top >= 0;
        return this.loose(isFine ? cylinder(height, bottom, top, node.center, node.smoothness) : NOTHING, look);
      }
      case 'square':
        return this.flat(isSize(...node.size) ? [square(node.size, node.center)] : []);
      case 'circle':
        return this.flat(isSize(node.radius) ? [circle(node.radius, node.smoothness)] : []);
      case 'polygon': {
        const paths = node.paths?.map((path) => path.map((index) => node.points[index]!)) ?? [node.points];
        const outlines = paths.filter((path) => path.length > 2);
        return this.flat(outlines.length ? this.kernel.readPolygon(outlines) : []);
      }
      case 'polyhedron':
        return { ...this.loose(toTriangles(node, this.kernel.triangulate), look), check: { name: 'This polyhedron', source, isReported: false } };
      case 'text': {
        const options = Object.fromEntries(node.options) as unknown as TextOptions; // checked where the tree is made
        const drawing = drawText(options, node.smoothness, this.supplies.fonts, (message) => this.report('WARNING', message, source));
        return this.flat(this.uniteDrawings([drawing]));
      }
      case 'import':
      case 'surface': {
        const { files } = this.supplies;
        files.onReading?.(node.file);
        const shape = node.type === 'import' ? this.import(node as FileNode, look) : this.readSurface(node as FileNode, look);
        files.onReading?.(undefined);
        return shape;
      }
    }
  }

  // ---- Files

  private readSurface(node: FileNode, look: Look): Built {
    const mesh = this.supplies.files.readSurface(node, (kind, message) => this.report(kind, message, node.source));
    return this.loose(mesh ?? NOTHING, look);
  }

  private import(node: FileNode, look: Look): Built {
    const { files } = this.supplies;
    const report: FileReport = (kind, message) => this.report(kind, message, node.source);
    const parts = files.readSolids(node, report);
    if (!parts) return this.flat(this.uniteDrawings(files.readDrawings(node, report)));
    const check: Check = { name: 'This imported shape', source: node.source, isReported: false };
    const shapes = parts.map(({ mesh, colors }): Loose => ({ ...this.loose({ ...mesh, tags: colors && this.toTags(colors, look) }, look), check: { ...check } }));
    if (shapes.length < 2) return shapes[0] ?? this.loose(NOTHING, look);
    // Objects can overlap. If one of them is not closed, all are shown as they are.
    const solids = shapes.map((shape) => this.kernel.toSolid(shape.mesh, shape.tag));
    if (solids.every((made) => made && !made.isMended)) {
      return this.combineSolids('union', shapes.map((shape, i) => ({ ...shape, solid: solids[i]!.solid })));
    }
    return { ...this.loose(joinMeshes(shapes.map(({ mesh }) => mesh), this.tagFor(look)), look), check };
  }

  /** A tag for the colour of each triangle. A colour around the whole shape counts more. */
  private toTags(colors: Uint8Array, look: Look): Uint32Array | undefined {
    if (look.color) return undefined;
    return Uint32Array.from({ length: colors.length / 4 }, (_, t) => {
      const color = colors.subarray(t * 4, t * 4 + 4);
      return this.tagFor(color[3] ? { ...look, color: [...color] } : look);
    });
  }

  private uniteDrawings(drawings: Drawing[]): Outline[] {
    const shapes = drawings.map(({ outlines, rule }) => (!outlines.length ? [] : rule === 'evenodd' ? this.kernel.readPolygon(outlines) : this.kernel.unite(outlines)));
    const filled = shapes.filter((outlines) => outlines.length);
    return filled.length < 2 ? (filled[0] ?? []) : this.kernel.combineFlat('union', filled);
  }

  // ---- What shapes look like

  private tagFor({ color, isCut }: Look): Tag {
    const key = color ? color.join() : isCut ? 'cut' : '';
    let tag = this.tags.get(key);
    if (tag === undefined) {
      this.tags.set(key, (tag = this.kernel.newTag()));
      this.looks.set(tag, { color, isCut });
    }
    return tag;
  }

  /** Of colours within each other, the outermost counts. */
  private lookOf(node: TreeNode, outer: Look): Look {
    return node.type === 'color' ? { ...outer, color: outer.color ?? toBytes(node.color) } : outer;
  }

  /** Makes a flat shape thick enough to be seen in the 3D view. */
  private toSlab(outlines: Outline[], look: Look): Loose {
    if (!outlines.length) return this.loose(NOTHING, look);
    const slab = { height: SLAB, center: false, twist: 0, scale: [1, 1] as [number, number], smoothness: { fn: 0, fa: 12, fs: 2 } };
    return this.loose(extrudeLinear(outlines, slab, this.kernel.triangulate), look);
  }

  private loose(mesh: TriangleMesh, look: Look): Loose {
    return { kind: 'mesh', mesh, tag: this.tagFor(look) };
  }

  /** Finding out whether there is anything takes working out the solid, which is better put off if it is clear. */
  private solid(solid: Solid, canBeEmpty = false): Volume {
    return canBeEmpty && this.kernel.isEmpty(solid) ? this.loose(NOTHING, PLAIN) : { kind: 'solid', solid };
  }

  private flat(outlines: Outline[]): Flat {
    return { kind: 'flat', outlines, parts: outlines.length ? [outlines] : [] };
  }

  private flatUnion(shapes: Flat[]): Flat {
    const filled = shapes.filter(({ parts }) => parts.length);
    if (filled.length < 2) return filled[0] ?? shapes[0]!;
    const { kernel } = this;
    let parts = filled.flatMap((shape) => shape.parts);
    return {
      kind: 'flat',
      get outlines() {
        if (parts.length > 1) parts = [kernel.combineFlat('union', parts)];
        return parts[0]!;
      },
      get parts() {
        return parts;
      },
    };
  }

  private toSolid(shape: Volume): Solid | undefined {
    if (shape.kind === 'solid') return shape.solid;
    const { check } = shape;
    if (!shape.solid && check?.flaw !== 'open') {
      const made = this.kernel.toSolid(shape.mesh, shape.tag);
      shape.solid = made?.solid;
      if (check) check.flaw = !made ? 'open' : made.isMended ? 'mended' : undefined;
    }
    if (check?.flaw && !check.isReported) {
      check.isReported = true;
      if (check.flaw === 'open') this.report('ERROR', `${check.name} is not closed, so it is left out where it is combined with other shapes`, check.source);
      else this.report('WARNING', `${check.name} has faces that do not fit together, which were turned or joined`, check.source);
    }
    if (check?.flaw === 'open') return undefined;
    if (!shape.solid) throw new Error('a shape is not closed');
    return this.kernel.isEmpty(shape.solid) ? undefined : shape.solid; // it may have been pressed flat
  }

  private toShow(built: Volume): { mesh: BuiltMesh; points: Float64Array } | undefined {
    const { points, triangles, runs } =
      built.kind === 'solid'
        ? this.kernel.toMesh(built.solid)
        : sortByTag(built.mesh, built.tag);
    if (!triangles.length) return undefined;
    const colors = new Uint8Array((triangles.length / 3) * 4);
    for (const { tag, start, end } of runs) {
      const { color, isCut } = this.looks.get(tag) ?? PLAIN;
      const bytes = color ?? (isCut ? [1, 0, 0, 0] : [0, 0, 0, 0]);
      for (let i = start; i < end; i++) colors.set(bytes, i * 4);
    }
    return { mesh: { positions: Float32Array.from(points), indices: triangles.slice(), colors }, points };
  }

  // ---- Operations

  /** The first child decides whether this is about flat shapes or solids. Others of the other kind are left out. */
  private select(children: Parts): Shapes {
    const first = children.find(({ built }) => built)?.built;
    if (!first) return children.map(() => undefined);
    const isFlat = first.kind === 'flat';
    const isOther = (built: Built | undefined) => !!built && (built.kind === 'flat') !== isFlat;
    const mixed = children.find(({ built }) => isOther(built) && !isNothing(built!));
    if (mixed) this.report('WARNING', 'Mixing 2D and 3D objects is not supported', mixed.source);
    return children.map(({ built, source }) => {
      if (!isOther(built)) return built;
      this.warnAboutKind(isFlat, source);
      return undefined;
    });
  }

  private warnAboutKind(wantsFlat: boolean, source: Span): void {
    this.report('WARNING', `Ignoring ${wantsFlat ? '3D' : '2D'} child object for ${wantsFlat ? '2D' : '3D'} operation`, source);
  }

  private unite(children: Parts): Built | undefined {
    const shapes = this.select(children).filter((shape) => shape !== undefined);
    if (shapes.length < 2) return shapes[0];
    if (shapes[0]!.kind === 'flat') {
      return this.flatUnion(shapes as Flat[]);
    }
    const real = (shapes as Volume[]).filter((shape) => !isNothing(shape));
    return real.length < 2 ? (real[0] ?? shapes[0]) : this.combineSolids('union', real);
  }

  private combineSolids(operation: Operation, shapes: Volume[]): Built {
    const solids = shapes.map((shape) => (isNothing(shape) ? undefined : this.toSolid(shape)));
    const there = solids.filter((solid) => solid !== undefined);
    const isEmpty = operation === 'union' ? !there.length : operation === 'difference' ? !solids[0] : there.length < solids.length;
    if (isEmpty) return this.loose(NOTHING, PLAIN);
    if (there.length === 1) return { kind: 'solid', solid: there[0]! };
    return this.solid(this.kernel.combine(operation, there), operation !== 'union');
  }

  private combine(operation: 'difference' | 'intersection', children: Parts): Built | undefined {
    const shapes = this.select(children);
    const first = shapes.find((shape) => shape);
    if (!first || shapes.length === 1) return first;
    const isEmpty = operation === 'difference' ? !shapes[0] : shapes.some((shape) => !shape);
    if (first.kind === 'flat') {
      if (isEmpty) return this.flat([]);
      const all = shapes.filter((shape): shape is Flat => !!shape);
      return all.length < 2 ? all[0] : this.flat(this.kernel.combineFlat(operation, all.map(({ outlines }) => outlines)));
    }
    if (isEmpty) return this.loose(NOTHING, PLAIN);
    return this.combineSolids(operation, (shapes as (Volume | undefined)[]).filter((shape) => shape !== undefined));
  }

  private uniteFlat(children: Parts): Flat | undefined {
    const shapes = children.flatMap(({ built, source }) => {
      if (!built) return [];
      if (built.kind === 'flat') return [built];
      this.warnAboutKind(true, source);
      return [];
    });
    return shapes.length ? this.flatUnion(shapes) : undefined;
  }

  private transform(shape: Built | undefined, matrix: Matrix, source: Span): Built | undefined {
    if (!shape) return undefined;
    if (!matrix.flat().every(Number.isFinite)) {
      this.report('WARNING', 'Transformation matrix contains Not-a-Number and/or Infinity - removing object.', source);
      return undefined;
    }
    if (shape.kind === 'solid') return this.solid(this.kernel.transform(shape.solid, matrix), isFlattening(matrix));
    if (shape.kind === 'mesh') {
      const solid = isFlattening(matrix) ? undefined : shape.solid && this.kernel.transform(shape.solid, matrix);
      return { ...shape, mesh: transformMesh(shape.mesh, matrix), solid };
    }
    const [[a, b, , dx], [c, d, , dy]] = matrix as [number[], number[]];
    const size = a! * d! - b! * c!;
    if (size === 0) {
      this.report('WARNING', 'Scaling a 2D object with 0 - removing object', source);
      return this.flat([]);
    }
    const moved = shape.outlines.map((outline) => {
      const points = outline.map(([x, y]): [number, number] => [a! * x + b! * y + dx!, c! * x + d! * y + dy!]);
      return size < 0 ? points.reverse() : points;
    });
    return this.flat(moved);
  }

  private hull(children: Parts, look: Look): Built | undefined {
    const shapes = this.select(children).filter((shape) => shape !== undefined);
    if (!shapes.length) return undefined;
    if (shapes[0]!.kind === 'flat') {
      const all = (shapes as Flat[]).map(({ outlines }) => outlines).filter((outlines) => outlines.length);
      return this.flat(all.length ? this.kernel.hullFlat(all) : []);
    }
    const points = (shapes as Volume[]).flatMap((shape) => listPoints(shape.kind === 'solid' ? this.kernel.toMesh(shape.solid) : shape.mesh));
    const hull = this.kernel.hullAround(points);
    return hull ? { kind: 'solid', solid: this.kernel.retag(hull, this.tagFor(look)) } : this.loose(NOTHING, look);
  }

  private minkowski(children: Parts, look: Look): Built | undefined {
    const shapes = this.select(children);
    const first = shapes.find((shape) => shape);
    if (!first || shapes.length === 1) return first;
    if (first.kind === 'flat') {
      const all = shapes.map((shape) => (shape as Flat | undefined)?.outlines ?? []);
      if (all.some((outlines) => !outlines.length)) return this.flat([]);
      return this.flat(all.reduce((sum, outlines) => this.kernel.unite(addOutlines(sum, outlines))));
    }
    const solids = (shapes as (Volume | undefined)[])
      .filter((shape) => shape && !isNothing(shape))
      .map((shape) => this.toSolid(shape!))
      .filter((solid) => solid !== undefined);
    if (solids.length < 2) return solids[0] ? { kind: 'solid', solid: solids[0] } : this.loose(NOTHING, look);
    const sum = solids.reduce((a, b) => addSolids(this.kernel, a!, b!))!;
    return { kind: 'solid', solid: this.kernel.retag(sum, this.tagFor(look)) };
  }

  private fill(children: Parts): Built | undefined {
    const shapes = this.select(children);
    if (shapes.find((shape) => shape)?.kind !== 'flat') {
      for (const { built, source } of children) if (built) this.report('WARNING', 'fill() not yet implemented for 3D', source);
      return this.unite(children.filter((_, i) => shapes[i]));
    }
    const outer = (shapes as (Flat | undefined)[]).flatMap((shape) => shape?.outlines ?? []).filter((outline) => signedArea(outline) > 0);
    return this.flat(this.kernel.unite(outer));
  }

  private project(children: Parts, isCut: boolean): Flat {
    const shapes = children.flatMap(({ built, source }) => {
      if (!built) return [];
      if (built.kind !== 'flat') return [built];
      this.warnAboutKind(false, source);
      return [];
    });
    const solids = shapes.map((shape) => this.toSolid(shape));
    // The shadow of an open shape is still clear.
    const open = isCut ? [] : shapes.flatMap((shape, i) => (solids[i] || shape.kind === 'solid' ? [] : [shadowOf(shape.mesh)]));
    const there = solids.filter((solid) => solid !== undefined);
    const outlines = there.map((solid) => (isCut ? this.kernel.cut(solid) : this.kernel.project(solid)));
    const all = [...outlines, ...open.map((shadow) => this.kernel.unite(shadow))].filter((shape) => shape.length);
    return this.flat(all.length < 2 ? (all[0] ?? []) : this.kernel.combineFlat('union', all));
  }

  private resize(shape: Built | undefined, size: Vector3, auto: [boolean, boolean, boolean], source: Span): Built | undefined {
    if (!shape || isNothing(shape)) return shape;
    const { min, max } = shape.kind === 'flat' ? boundsOfOutlines(shape.outlines) : shape.kind === 'solid' ? this.kernel.boundsOf(shape.solid) : boundsOf(shape.mesh);
    const axes = shape.kind === 'flat' ? [0, 1] : [0, 1, 2];
    const factors = [1, 1, 1];
    for (const i of axes) {
      const now = max[i]! - min[i]!;
      if (size[i]! > 0 && now > 0) factors[i] = size[i]! / now;
    }
    const largest = Math.max(...axes.map((i) => (size[i]! > 0 ? factors[i]! : 0)));
    for (const i of axes) if (!(size[i]! > 0) && auto[i] && largest > 0) factors[i] = largest;
    return this.transform(shape, factors.map((factor, row) => [0, 1, 2, 3].map((column) => (row === column ? factor : 0))).concat([[0, 0, 0, 1]]), source);
  }
}

const isNothing = (built: Built): boolean => (built.kind === 'flat' ? !built.parts.length : built.kind === 'mesh' && isEmptyMesh(built.mesh));

const withoutBackground = (nodes: TreeNode[]): TreeNode[] => nodes.filter((node) => !node.modifiers.includes('%'));

function joinShown(meshes: BuiltMesh[]): BuiltMesh | undefined {
  if (meshes.length < 2) return meshes[0];
  let count = 0;
  const indices = meshes.flatMap((mesh) => {
    const first = count;
    count += mesh.positions.length / 3;
    return [mesh.indices.map((index) => index + first)];
  });
  const join = <T extends Float32Array | Uint32Array | Uint8Array>(joined: T, lists: T[]): T => {
    let end = 0;
    for (const list of lists) {
      joined.set(list, end);
      end += list.length;
    }
    return joined;
  };
  const sum = (lists: { length: number }[]) => lists.reduce((total, { length }) => total + length, 0);
  const [positions, colors] = [meshes.map((mesh) => mesh.positions), meshes.map((mesh) => mesh.colors)];
  return {
    positions: join(new Float32Array(sum(positions)), positions),
    indices: join(new Uint32Array(sum(indices)), indices),
    colors: join(new Uint8Array(sum(colors)), colors),
  };
}

const NOTHING: TriangleMesh = { points: new Float64Array(0), triangles: new Uint32Array(0) };

/** The triangles of a mesh from above, all counter-clockwise. */
function shadowOf({ points, triangles }: TriangleMesh): Outline[] {
  const outlines: Outline[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const outline = [0, 1, 2].map((k): [number, number] => [points[triangles[i + k]! * 3]!, points[triangles[i + k]! * 3 + 1]!]);
    const area = signedArea(outline);
    if (area !== 0) outlines.push(area > 0 ? outline : outline.reverse());
  }
  return outlines;
}

/** Undefined if there is no colour, as when only a transparency is given. */
function toBytes(color: number[]): number[] | undefined {
  if (color.slice(0, 3).some((value) => !(value >= 0))) return undefined;
  const [r, g, b, a = 1] = color.map((value) => Math.trunc(Math.min(1, value) * 255));
  // An alpha of zero stands for no colour.
  return [r!, g!, b!, Math.max(1, a)];
}
