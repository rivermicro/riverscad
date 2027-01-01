// Writes solids as STEP (ISO 10303-21, with the schema AP214), which CAD programs read.
//
// Triangles in the same plane become one face, with as few edges as it needs, so that flat sides
// can be worked with. That can be turned off.

import type { StepFaces } from '../engine/formats';
import { type Edge, type Face, findFaces } from './faces.ts';
import type { ExportMesh } from './mesh.ts';
import { Shape } from './shape.ts';
import { acrossOf, subtract, unit, type Vector } from './vectors.ts';

/** How exact the file claims to be. */
const UNCERTAINTY = '1.E-05';

export function writeStep(mesh: ExportMesh, stepFaces: StepFaces = 'faceted', date = new Date()): string {
  return new Writer(new Shape(mesh), stepFaces).write(date);
}

/** STEP wants a point in every number that is not a whole one by its type. */
function real(value: number): string {
  const text = String(Number(value.toPrecision(13)) + 0).toUpperCase();
  if (text.includes('.')) return text;
  return text.includes('E') ? text.replace('E', '.E') : `${text}.`;
}

const list = (items: string[]): string => `(${items.join(',')})`;

class Writer {
  private readonly shape: Shape;
  private readonly lines: string[] = [];
  private readonly stepFaces: StepFaces;
  private readonly directions = new Map<string, string>();
  private readonly styles = new Map<string, string>();
  private readonly styled: string[] = [];

  constructor(shape: Shape, stepFaces: StepFaces) {
    this.shape = shape;
    this.stepFaces = stepFaces;
  }

  write(date: Date): string {
    const context = this.writeContext();
    const axes = this.add(`AXIS2_PLACEMENT_3D('',${this.addPoint([0, 0, 0])},${this.addDirection([0, 0, 1])},${this.addDirection([1, 0, 0])})`);
    const { solids, surfaces } = this.addBodies();
    const type = surfaces.length ? 'SHAPE_REPRESENTATION' : 'ADVANCED_BREP_SHAPE_REPRESENTATION';
    const representation = this.add(`${type}('',${list([axes, ...solids, ...surfaces])},${context})`);
    this.writeProduct(representation);
    if (this.styled.length) this.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',${list(this.styled)},${context})`);
    return [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('OpenSCAD model'),'2;1');",
      `FILE_NAME('model','${date.toISOString().slice(0, 19)}',(''),(''),'','','');`,
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
      'ENDSEC;',
      'DATA;',
      ...this.lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n');
  }

  private add(entity: string): string {
    const name = `#${this.lines.length + 1}`;
    this.lines.push(`${name}=${entity};`);
    return name;
  }

  // ---- What the file is about

  /** Millimetres and radians. */
  private writeContext(): string {
    const length = this.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const angle = this.add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const solidAngle = this.add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    const uncertainty = this.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${UNCERTAINTY}),${length},'distance_accuracy_value','')`);
    return this.add(
      `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${uncertainty}))` +
        `GLOBAL_UNIT_ASSIGNED_CONTEXT(${list([length, angle, solidAngle])})REPRESENTATION_CONTEXT('',''))`,
    );
  }

  private writeProduct(representation: string): void {
    const application = this.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    this.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${application})`);
    const productContext = this.add(`PRODUCT_CONTEXT('',${application},'mechanical')`);
    const product = this.add(`PRODUCT('model','model','',(${productContext}))`);
    this.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${product}))`);
    const formation = this.add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
    const definitionContext = this.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${application},'design')`);
    const definition = this.add(`PRODUCT_DEFINITION('design','',${formation},${definitionContext})`);
    const shape = this.add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`);
    this.add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${representation})`);
  }

  // ---- Solids

  private addBodies(): { solids: string[]; surfaces: string[] } {
    const { shape } = this;
    const solids: { part: number[]; volume: number; hollows: number[][] }[] = [];
    const hollows: { part: number[]; volume: number }[] = [];
    const open: number[][] = [];
    for (const part of shape.parts) {
      if (!shape.isClosed(part)) {
        open.push(part);
        continue;
      }
      const volume = shape.volume(part);
      if (volume < 0) hollows.push({ part, volume });
      else solids.push({ part, volume, hollows: [] });
    }
    solids.sort((a, b) => a.volume - b.volume);
    for (const { part, volume } of hollows) {
      const [inside] = shape.corners(part[0]!);
      const around = solids.find((solid) => solid.volume >= -volume && shape.contains(solid.part, inside));
      if (around) {
        around.hollows.push(part);
      } else {
        shape.flip(part);
        solids.push({ part, volume: -volume, hollows: [] });
      }
    }
    return {
      solids: solids.map(({ part, hollows: inner }) => {
        const outer = this.addShell('CLOSED_SHELL', part);
        if (!inner.length) return this.add(`MANIFOLD_SOLID_BREP('',${outer})`);
        const voids = inner.map((hollow) => this.add(`ORIENTED_CLOSED_SHELL('',*,${this.addShell('CLOSED_SHELL', hollow)},.T.)`));
        return this.add(`BREP_WITH_VOIDS('',${outer},${list(voids)})`);
      }),
      surfaces: open.map((part) => this.add(`SHELL_BASED_SURFACE_MODEL('',(${this.addShell('OPEN_SHELL', part)}))`)),
    };
  }

  private addShell(type: string, part: number[]): string {
    const flats = this.shape.flats(part, this.stepFaces !== 'triangles');
    const faces = findFaces(this.shape, flats);
    const vertices = new Map<number, string>();
    const vertexAt = (point: number): string => {
      let known = vertices.get(point);
      if (!known) vertices.set(point, (known = this.addVertex(this.shape.point(point))));
      return known;
    };
    const edges = new Map<Edge, string>();
    const edgeOf = (edge: Edge): string => {
      let known = edges.get(edge);
      if (!known) {
        const line = this.addLine(this.shape.point(edge.from), this.shape.point(edge.to));
        edges.set(edge, (known = this.add(`EDGE_CURVE('',${vertexAt(edge.from)},${vertexAt(edge.to)},${line},.T.)`)));
      }
      return known;
    };
    return this.add(`${type}('',${list(faces.map((face) => this.addFace(face, edgeOf)))})`);
  }

  private addFace({ origin, normal, loops, color }: Face, edgeOf: (edge: Edge) => string): string {
    const bounds = loops.map((loop, i) => {
      const edges = loop.map(({ edge, isForward }) => this.add(`ORIENTED_EDGE('',*,*,${edgeOf(edge)},${isForward ? '.T.' : '.F.'})`));
      const edgeLoop = this.add(`EDGE_LOOP('',${list(edges)})`);
      return this.add(`${i ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${edgeLoop},.T.)`);
    });
    const plane = this.add(`PLANE('',${this.addPlacement(origin, normal, acrossOf(normal))})`);
    const face = this.add(`ADVANCED_FACE('',${list(bounds)},${plane},.T.)`);
    if (color) this.styled.push(this.add(`STYLED_ITEM('color',(${this.addStyle(color)}),${face})`));
    return face;
  }

  private addLine(from: Vector, to: Vector): string {
    return this.add(`LINE('',${this.addPoint(from)},${this.add(`VECTOR('',${this.addDirection(unit(subtract(to, from)))},1.)`)})`);
  }

  private addVertex(point: Vector): string {
    return this.add(`VERTEX_POINT('',${this.addPoint(point)})`);
  }

  private addPlacement(origin: Vector, axis: Vector, along: Vector): string {
    return this.add(`AXIS2_PLACEMENT_3D('',${this.addPoint(origin)},${this.addDirection(axis)},${this.addDirection(along)})`);
  }

  private addPoint(point: Vector): string {
    return this.add(`CARTESIAN_POINT('',${list(point.map(real))})`);
  }

  private addDirection(direction: Vector): string {
    const text = list(direction.map(real));
    let known = this.directions.get(text);
    if (!known) this.directions.set(text, (known = this.add(`DIRECTION('',${text})`)));
    return known;
  }

  /** What a face with this colour looks like. */
  private addStyle(color: string): string {
    let known = this.styles.get(color);
    if (!known) {
      const rgb = this.add(`COLOUR_RGB('',${color.split(' ').map((value) => real(Number((Number(value) / 255).toFixed(6)))).join(',')})`);
      const fill = this.add(`FILL_AREA_STYLE('',(${this.add(`FILL_AREA_STYLE_COLOUR('',${rgb})`)}))`);
      const side = this.add(`SURFACE_SIDE_STYLE('',(${this.add(`SURFACE_STYLE_FILL_AREA(${fill})`)}))`);
      known = this.add(`PRESENTATION_STYLE_ASSIGNMENT((${this.add(`SURFACE_STYLE_USAGE(.BOTH.,${side})`)}))`);
      this.styles.set(color, known);
    }
    return known;
  }
}
