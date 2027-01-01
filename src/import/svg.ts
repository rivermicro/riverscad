// Reads SVG files: the outlines of their shapes, whatever their colours are.

import { boundsOfOutlines } from '../geometry/outlines.ts';
import type { Smoothness } from '../lang/tree';
import type { Drawing } from './drawing';
import { type Point, type Transform, IDENTITY, combine, fitViewBox, readLength, readNumbers, readTransform, readViewBox, toNumber, transformPoint } from './svgNumbers.ts';
import { ellipse, isFilled, readPath, rectangle } from './svgPath.ts';
import { type Stroke, strokeOutline } from './svgStroke.ts';
import { type Attributes, readXml } from './xml.ts';

export interface SvgOptions {
  /** Only the elements with this id. */
  id?: string;
  /** Only what is in the layers with this name, as Inkscape makes them. */
  layer?: string;
  /** How many units without a name are in an inch. */
  dpi: number;
  center: boolean;
  /** SVG files have a size of their own, so these two do nothing. */
  scale: number;
  origin: [number, number];
  smoothness: Smoothness;
}

interface Element {
  name: string;
  attributes: Attributes;
  children: Element[];
}

/** Throws an error if the file is not valid XML. */
export function readSvg(text: string, options: SvgOptions, warn: (message: string) => void): Drawing[] {
  const root = readElements(text);
  const drawings = drawElements(root, options, warn);
  const { place, move } = placeOnPage(root, options.dpi);
  transformDrawings(drawings, place);
  if (options.center) transformDrawings(drawings, toCenter(drawings));
  transformDrawings(drawings, move);
  // A page without a size has nothing on it.
  const isReal = (outline: Point[]) => outline.length > 2 && outline.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  for (const drawing of drawings) drawing.outlines = drawing.outlines.filter(isReal);
  return drawings.filter(({ outlines }) => outlines.length);
}

function readElements(text: string): Element {
  const root: Element = { name: '', attributes: {}, children: [] };
  const open = [root];
  readXml(text, {
    open(name, attributes) {
      const element = { name, attributes, children: [] };
      open.at(-1)!.children.push(element);
      open.push(element);
    },
    close: () => open.pop(),
  });
  return root;
}

function transformDrawings(drawings: Drawing[], transform: Transform): void {
  const isMirrored = transform[0] * transform[3] < transform[1] * transform[2];
  for (const drawing of drawings) {
    drawing.outlines = drawing.outlines.map((outline) => {
      const points = outline.map((point) => transformPoint(transform, point));
      return isMirrored ? points.reverse() : points;
    });
  }
}

const moveBy = (x: number, y: number): Transform => [1, 0, 0, 1, x, y];

function toCenter(drawings: Drawing[]): Transform {
  const { min, max } = boundsOfOutlines(drawings.flatMap(({ outlines }) => outlines));
  return moveBy(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2);
}

// ---- The page

const MM_PER_INCH = 25.4;
const UNITS: Record<string, number> = { mm: 1, cm: 10, in: MM_PER_INCH, pt: MM_PER_INCH / 72, pc: MM_PER_INCH / 6, px: MM_PER_INCH / 96 };

/**
 * From the units of the file to millimetres, with y going up from the bottom of the page. `move` is for a view box that
 * starts elsewhere. That moves things down instead of up, by less if the size is in percent, and also if they are centered:
 * OpenSCAD does so, and models rely on where things are.
 */
function placeOnPage(root: Element, dpi: number): { place: Transform; move: Transform } {
  const unit = MM_PER_INCH / dpi;
  const size = (text: string | undefined, boxSize: number): number => {
    const length = readLength(text);
    if (!length) return boxSize * unit;
    if (length.unit === '%') return (boxSize * unit * length.value) / 100;
    if (length.unit === 'em' || length.unit === 'ex') return boxSize;
    if (length.unit && !Object.hasOwn(UNITS, length.unit)) return boxSize * unit;
    return length.value * (UNITS[length.unit] ?? unit);
  };
  const share = (text: string | undefined): number => {
    const length = readLength(text);
    return length?.unit === '%' ? length.value / 100 : 1;
  };
  // As in OpenSCAD, the last page counts for everything if a file has pages in pages. Without a view box, it keeps the scale.
  let pageHeight = 0;
  let scale: Point = [1, 1];
  let offset: Point = [0, 0];
  let move = IDENTITY;
  for (const { width, height, viewBox, preserveAspectRatio } of findPages(root)) {
    const box = readViewBox(viewBox);
    pageHeight = size(height, box?.[3] ?? 0);
    if (!box) continue;
    const [x, y, boxWidth, boxHeight] = box;
    const fit = fitViewBox([size(width, boxWidth), pageHeight], [boxWidth, boxHeight], preserveAspectRatio);
    ({ scale, offset } = fit);
    move = moveBy(-x * scale[0] * share(width), -y * scale[1] * share(height));
  }
  return { place: [scale[0], 0, 0, -scale[1], offset[0], pageHeight - offset[1]], move };
}

function findPages(root: Element): Attributes[] {
  const pages: Attributes[] = [];
  const visit = ({ name, attributes, children }: Element) => {
    if (name === 'defs') return;
    if (name === 'svg') pages.push(attributes);
    for (const child of children) visit(child);
  };
  visit(root);
  return pages;
}

// ---- What is drawn

/** What decides whether an element shows, besides itself. */
interface Situation {
  transform: Transform;
  isInLayer: boolean;
  isSelected: boolean;
  isHidden: boolean;
  /** Whether the same is also in the drawing by itself. Selecting that does not select its copies. */
  isCopy: boolean;
  /** The elements that are being repeated, as they must not repeat themselves. */
  repeated: Element[];
}

/** With `use` in `use`, a small file can have any number of them. */
const MAX_ELEMENTS = 1_000_000;
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
/** Only these can be moved, hidden and selected. What is in other elements shows nevertheless. */
const SELECTABLE = new Set([...SHAPES, 'g', 'use', 'text', 'tspan']);

function drawElements(root: Element, { id, layer, smoothness }: SvgOptions, warn: (message: string) => void): Drawing[] {
  const drawings: Drawing[] = [];
  const byId = new Map<string, { element: Element; isDefinition: boolean }>();
  const index = (element: Element, isDefinition: boolean) => {
    const name = element.attributes.id;
    if (name !== undefined && !byId.has(name)) byId.set(name, { element, isDefinition });
    for (const child of element.children) index(child, isDefinition || element.name === 'defs');
  };
  index(root, false);
  const isAll = id === undefined && layer === undefined;
  let isFound = isAll;
  let count = 0;

  const visit = (element: Element, situation: Situation) => {
    const { name, attributes } = element;
    if (++count > MAX_ELEMENTS) throw new Error('too many elements');
    // Definitions only show where they are used.
    if (name === 'defs') return;
    if (SELECTABLE.has(name)) {
      situation = { ...situation, transform: combine(situation.transform, readTransform(attributes.transform)) };
      if (isHidden(attributes)) situation.isHidden = true;
      const isLayer = layer !== undefined && attributes['inkscape:groupmode'] === 'layer' && attributes['inkscape:label'] === layer;
      if (isLayer) situation.isInLayer = true;
      if (!situation.isCopy && (id === undefined ? isLayer : attributes.id === id && situation.isInLayer)) {
        // Selecting something shows it, even if it is hidden or in something that is.
        situation.isSelected = isFound = true;
        situation.isHidden = false;
      }
      if (SHAPES.has(name) && situation.isSelected && !situation.isHidden) drawings.push(...drawShape(element, situation.transform, smoothness));
    }
    if (name === 'use') repeat(element, situation);
    for (const child of element.children) visit(child, situation);
  };

  const repeat = ({ attributes }: Element, situation: Situation) => {
    const target = /^#(.*)/s.exec(attributes.href ?? attributes['xlink:href'] ?? '');
    const found = target && byId.get(target[1]!);
    if (!found || situation.repeated.includes(found.element)) return;
    const { element, isDefinition } = found;
    const moved = combine(situation.transform, [1, 0, 0, 1, toNumber(attributes.x), toNumber(attributes.y)]);
    const transform = element.name === 'symbol' || element.name === 'svg' ? combine(moved, fitSymbol(element, attributes)) : moved;
    visit(element, { ...situation, transform, isCopy: situation.isCopy || !isDefinition, repeated: [...situation.repeated, element] });
  };

  visit(root, { transform: IDENTITY, isInLayer: layer === undefined, isSelected: isAll, isHidden: false, isCopy: false, repeated: [] });
  if (!isFound) {
    const filters = [...(id === undefined ? [] : [`id = "${id}"`]), ...(layer === undefined ? [] : [`layer = "${layer}"`])];
    warn(`import() filter ${filters.join(', ')} did not match anything`);
  }
  return drawings;
}

/** A symbol with a view box fills the size that it is used in. */
function fitSymbol({ attributes }: Element, use: Attributes): Transform {
  const box = readViewBox(attributes.viewBox);
  const [width, height] = [toNumber(use.width ?? attributes.width), toNumber(use.height ?? attributes.height)];
  if (!box || !width || !height) return IDENTITY;
  const { scale, offset } = fitViewBox([width, height], [box[2], box[3]], attributes.preserveAspectRatio);
  return [scale[0], 0, 0, scale[1], offset[0] - box[0] * scale[0], offset[1] - box[1] * scale[1]];
}

/** What the style attribute says. Style sheets do not count. */
function readStyle(attributes: Attributes, name: string): string | undefined {
  for (const declaration of (attributes.style ?? '').split(';')) {
    const colon = declaration.indexOf(':');
    if (colon >= 0 && declaration.slice(0, colon).trim() === name) return declaration.slice(colon + 1).trim() || undefined;
  }
  return undefined;
}

const isHidden = (attributes: Attributes): boolean => (readStyle(attributes, 'display') ?? attributes.display) === 'none';

/** Thinner lines get a width of 1. */
const THINNEST = 0.01;

function readStroke(attributes: Attributes): Stroke {
  const get = (name: string) => attributes[name] ?? readStyle(attributes, name);
  const width = toNumber(get('stroke-width'));
  const [cap, join] = [get('stroke-linecap'), get('stroke-linejoin')];
  return {
    width: width < THINNEST ? 1 : width,
    cap: cap === 'round' || cap === 'square' ? cap : 'butt',
    join: join === 'round' || join === 'bevel' ? join : 'miter',
  };
}

function readPoints(text: string | undefined): Point[] {
  const numbers = readNumbers(text ?? '');
  return Array.from({ length: numbers.length >> 1 }, (_, i): Point => [numbers[2 * i] ?? 0, numbers[2 * i + 1] ?? 0]);
}

/** Closed lines are filled, others are drawn with their width. */
function drawShape({ name, attributes }: Element, transform: Transform, smoothness: Smoothness): Drawing[] {
  const get = (attribute: string): number => toNumber(attributes[attribute]);
  const filled: Point[][] = [];
  const lines: Point[][] = [];
  if (name === 'rect') {
    const size: Point = [get('width'), get('height')];
    if (size[0] && size[1]) filled.push(rectangle([get('x'), get('y')], size, [get('rx'), get('ry')], smoothness));
  } else if (name === 'circle') filled.push(ellipse([get('cx'), get('cy')], [get('r'), get('r')], smoothness));
  else if (name === 'ellipse') filled.push(ellipse([get('cx'), get('cy')], [get('rx'), get('ry')], smoothness));
  else if (name === 'line') lines.push([[get('x1'), get('y1')], [get('x2'), get('y2')]]); // prettier-ignore
  else if (name === 'polygon') filled.push(readPoints(attributes.points));
  else if (name === 'polyline') lines.push(readPoints(attributes.points));
  else for (const path of readPath(attributes.d ?? '', smoothness)) (isFilled(path) ? filled : lines).push(path.points);

  const strokes = lines.filter(({ length }) => length).map((line) => strokeOutline(line, readStroke(attributes)));
  const drawings: Drawing[] = [];
  if (filled.length) drawings.push({ outlines: filled, rule: 'evenodd' });
  if (strokes.length) drawings.push({ outlines: strokes, rule: 'nonzero' });
  transformDrawings(drawings, transform);
  return drawings;
}
