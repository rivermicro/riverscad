// The built-in modules that make or change shapes.

import { readDirection, readScript } from '../text/tags.ts';
import { parseColor } from './colors.ts';
import { cos, sin } from './trigonometry.ts';
import type { Matrix, Shape, Smoothness, Vector2, Vector3 } from './tree';
import { print, typeName, type Value } from './values.ts';

export interface ModuleContext {
  warn(message: string): void;
  /** Reports an error, but the model goes on. */
  error(message: string, hasPlace?: boolean): void;
  deprecate(message: string, hasPlace?: boolean): void;
  /** The value of $fn and the like. */
  special(name: string): Value;
  /** Where a file named in the source would be. */
  findFile(name: string): string;
}

export interface BuiltinModule {
  params: string[];
  /** Whether it does something with its children. */
  takesChildren: boolean;
  build(args: Value[], context: ModuleContext): Shape;
}

export const modules = new Map<string, BuiltinModule>();

const shape = (name: string, params: string[], build: BuiltinModule['build']) => modules.set(name, { params, takesChildren: false, build });
const operation = (name: string, params: string[], build: BuiltinModule['build']) => modules.set(name, { params, takesChildren: true, build });

const isNumber = (value: Value): value is number => typeof value === 'number';
const isFiniteNumber = (value: Value): value is number => typeof value === 'number' && Number.isFinite(value);
/** Whole numbers only, and nothing below zero. */
const toCount = (value: Value, fallback: number): number => (isFiniteNumber(value) ? Math.max(0, Math.trunc(value)) : fallback);

const SMALLEST = 0.01;

function getSmoothness({ special, warn }: ModuleContext): Smoothness {
  const read = (name: string) => {
    const value = special(name);
    return isNumber(value) ? value : 0;
  };
  let [fn, fa, fs] = [read('$fn'), read('$fa'), read('$fs')];
  if (fn < 0) {
    warn('$fn negative - setting to 0');
    fn = 0;
  }
  if (fs < SMALLEST) {
    warn(`$fs too small - clamping to ${SMALLEST.toFixed(6)}`);
    fs = SMALLEST;
  }
  if (fa < SMALLEST) {
    warn(`$fa too small - clamping to ${SMALLEST.toFixed(6)}`);
    fa = SMALLEST;
  }
  return { fn, fa, fs };
}

/** A vector of exactly as many numbers, or the same number for all. */
function toSize(value: Value, count: number): number[] | undefined {
  if (isNumber(value)) return Array<number>(count).fill(value);
  return Array.isArray(value) && value.length === count && value.every(isNumber) ? value : undefined;
}

/** Three numbers, or two, which leaves z as it is given. */
function toVector3(value: Value, z: number, accept: (v: Value) => v is number = isFiniteNumber): Vector3 | undefined {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3) || !value.every(accept)) return undefined;
  return [value[0] as number, value[1] as number, (value[2] as number | undefined) ?? z];
}

/** OpenSCAD says nothing when one of two values is not a number, other than for three. */
const isSilent = (value: Value): boolean => Array.isArray(value) && value.length === 2 && !value.every(isNumber);

// ---- 3D shapes

shape('cube', ['size', 'center'], ([size, center], { warn }) => {
  const sides = toSize(size, 3);
  if (!sides && size !== undefined) warn(`Unable to convert cube(size=${print(size)}, ...) parameter to a number or a vec3 of numbers`);
  return { type: 'cube', size: (sides ?? [1, 1, 1]) as Vector3, center: center === true };
});

const isOn = (value: Value): boolean => value === true || (isNumber(value) && value !== 0);

/** A radius, which may be given as a diameter. */
function toRadius(radius: Value, diameter: Value, suffix: string, { warn }: ModuleContext): number | undefined {
  if (isNumber(diameter)) {
    if (isNumber(radius)) warn(`Ignoring radius variable "r${suffix}" as diameter "d${suffix}" is defined too.`);
    return diameter / 2;
  }
  return isNumber(radius) ? radius : undefined;
}

shape('sphere', ['r', 'd'], ([r, d], context) => {
  const smoothness = getSmoothness(context);
  return { type: 'sphere', radius: toRadius(r, d, '', context) ?? 1, smoothness };
});

shape('cylinder', ['h', 'r1', 'r2', 'center', 'r', 'd', 'd1', 'd2'], ([h, r1, r2, center, r, d, d1, d2], context) => {
  const smoothness = getSmoothness(context);
  const both = toRadius(r, d, '', context);
  const bottom = toRadius(r1, d1, '1', context);
  const top = toRadius(r2, d2, '2', context);
  if (both !== undefined && (bottom !== undefined || top !== undefined)) context.warn('Cylinder parameters ambiguous');
  return {
    type: 'cylinder',
    height: isNumber(h) ? h : 1,
    bottom: bottom ?? both ?? 1,
    top: top ?? both ?? 1,
    center: isOn(center),
    smoothness,
  };
});

/** Lists of lists of indexes: the faces of a polyhedron, or the paths of a polygon. */
function toIndexes(lists: Value[], name: string, count: number, { warn, error }: ModuleContext): number[][] {
  return lists.flatMap((list, i) => {
    if (!Array.isArray(list)) {
      error(`Unable to convert ${name}[${i}] = ${print(list)} to a vector of numbers`);
      return [];
    }
    const indexes = list.flatMap((value, j) => {
      if (!isNumber(value)) {
        error(`Unable to convert ${name}[${i}][${j}] = ${print(value)} to a number`);
        return [];
      }
      const index = toCount(value, 0);
      if (index < count) return [index];
      warn(`Point index ${index} is out of bounds (from ${name}[${i}][${j}])`);
      return [];
    });
    return [indexes];
  });
}

shape('polyhedron', ['points', 'faces', 'convexity', 'triangles'], ([points, faces, convexity, triangles], context) => {
  const { error, deprecate } = context;
  const result: Shape = { type: 'polyhedron', points: [], faces: [], convexity: toCount(convexity, 1) };
  if (!Array.isArray(points)) {
    error(`Unable to convert points = ${print(points)} to a vector of coordinates`);
    return result;
  }
  result.points = points.map((point, i) => {
    const vector = toVector3(point, 0);
    if (!vector) error(`Unable to convert points[${i}] = ${print(point)} to a vec3 of numbers`);
    return vector ?? [0, 0, 0];
  });
  if (faces === undefined && triangles !== undefined) {
    deprecate('polyhedron(triangles=[]) will be removed in future releases. Use polyhedron(faces=[]) instead.');
    faces = triangles;
  }
  if (Array.isArray(faces)) result.faces = toIndexes(faces, 'faces', points.length, context).filter((face) => face.length > 2);
  else error(`Unable to convert faces = ${print(faces)} to a vector of vector of point indices`);
  return result;
});

// ---- 2D shapes

shape('square', ['size', 'center'], ([size, center], { warn }) => {
  const sides = toSize(size, 2);
  if (!sides && size !== undefined) warn(`Unable to convert square(size=${print(size)}, ...) parameter to a number or a vec2 of numbers`);
  return { type: 'square', size: (sides ?? [1, 1]) as Vector2, center: isOn(center) };
});

shape('circle', ['r', 'd'], ([r, d], context) => {
  const smoothness = getSmoothness(context);
  return { type: 'circle', radius: toRadius(r, d, '', context) ?? 1, smoothness };
});

shape('polygon', ['points', 'paths', 'convexity'], ([points, paths, convexity], context) => {
  const { error } = context;
  const result: Shape = { type: 'polygon', points: [], convexity: toCount(convexity, 1) };
  if (!Array.isArray(points)) {
    error(`Unable to convert points = ${print(points)} to a vector of coordinates`);
    return result;
  }
  result.points = points.map((point, i) => {
    if (Array.isArray(point) && point.length === 2 && point.every(isFiniteNumber)) return point as Vector2;
    error(`Unable to convert points[${i}] = ${print(point)} to a vec2 of numbers`);
    return [0, 0];
  });
  if (Array.isArray(paths)) {
    const converted = toIndexes(paths, 'paths', points.length, context);
    if (converted.length) result.paths = converted;
  } else if (paths !== undefined) {
    error(`Unable to convert paths = ${print(paths)} to a vector of vector of point indices`);
  }
  return result;
});

const TEXT_PARAMS = ['text', 'size', 'font', 'halign', 'valign', 'spacing', 'direction', 'language', 'script'];

shape('text', TEXT_PARAMS, (args, context) => {
  const given = Object.fromEntries(TEXT_PARAMS.map((name, i) => [name, args[i]]));
  const smoothness = getSmoothness(context);
  const get = <T extends number | string>(name: string, fallback: T): T extends number ? number : string => {
    type Wide = T extends number ? number : string;
    const type = typeof fallback;
    const value = given[name];
    if (value === undefined) return fallback as unknown as Wide;
    if (typeof value === type) return value as unknown as Wide;
    context.warn(`text(..., ${name}=${print(value)}) Invalid type: expected ${type}, found ${typeName(value)}`);
    return fallback as unknown as Wide;
  };
  const size = get('size', 10);
  const text = get('text', '');
  const spacing = get('spacing', 1);
  const font = get('font', '');
  const wantedDirection = get('direction', '');
  const language = get('language', 'en');
  const script = readScript(get('script', ''), text);
  const halign = get('halign', 'default');
  const valign = get('valign', 'default');
  return {
    type: 'text',
    options: [
      ['text', text],
      ['size', size],
      ['spacing', spacing],
      ['font', font],
      ['direction', readDirection(wantedDirection, script)],
      ['language', language],
      ...(script ? [['script', script] as [string, Value]] : []),
      ['halign', halign],
      ['valign', valign],
    ],
    smoothness,
  };
});

// ---- Files

shape('import', ['file', 'layer', 'convexity', 'origin', 'scale', 'width', 'height', 'filename', 'layername', 'center', 'dpi', 'id'], (args, context) => {
  let [file, layer, convexity, origin, scale, , , filename, layername, center, dpi, id] = args;
  if (file === undefined && filename !== undefined) {
    context.deprecate('filename= is deprecated. Please use file=', false);
    file = filename;
  }
  if (layer === undefined && layername !== undefined) {
    context.deprecate('layername= is deprecated. Please use layer=', false);
    layer = layername;
  }
  const smoothness = getSmoothness(context);
  const path = file === undefined ? '' : context.findFile(typeof file === 'string' ? file : print(file));
  const point = Array.isArray(origin) && origin.length === 2 && origin.every(isNumber) ? origin : [0, 0];
  const isSvg = /\.svg$/i.test(path);
  if (isNumber(dpi) && dpi < 0.001) {
    context.warn('Invalid dpi value given, using 72 instead. It must be at least 0.001');
    dpi = undefined;
  }
  const toName = (value: Value): string => (typeof value === 'string' ? value : print(value));
  return {
    type: 'import',
    file: path,
    options: [
      ...(id === undefined ? [] : [['id', toName(id)] as [string, Value]]),
      ...(layer === undefined ? [] : [['layer', toName(layer)] as [string, Value]]),
      ['origin', point],
      ...(isSvg ? [['dpi', isNumber(dpi) ? dpi : 72] as [string, Value]] : []),
      ['scale', isNumber(scale) && scale > 0 ? scale : 1],
      ['center', center === true],
      ['convexity', Math.max(1, toCount(convexity, 1))],
    ],
    smoothness,
  };
});

shape('surface', ['file', 'center', 'convexity', 'invert'], ([file, center, , invert], context) => ({
  type: 'surface',
  file: typeof file === 'string' ? context.findFile(file) : '',
  options: [
    ['center', center === true],
    ['invert', invert === true],
  ],
}));

// ---- Combining

for (const name of ['group', 'union', 'difference', 'intersection', 'hull', 'fill'] as const) operation(name, [], () => ({ type: name }));
operation('minkowski', ['convexity'], ([convexity]) => ({ type: 'minkowski', convexity: toCount(convexity, 0) }));
operation('render', ['convexity'], ([convexity]) => ({ type: 'render', convexity: toCount(convexity, 1) }));

// ---- Moving

const identity = (): Matrix => [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
];

operation('translate', ['v'], ([v], { warn }) => {
  const matrix = identity();
  const offset = toVector3(v, 0);
  if (offset) offset.forEach((value, i) => (matrix[i]![3] = value));
  else if (!isSilent(v)) warn(`Unable to convert translate(${print(v)}) parameter to a vec3 or vec2 of numbers`);
  return { type: 'multmatrix', matrix };
});

operation('scale', ['v'], ([v], { warn }) => {
  const matrix = identity();
  const factors = isNumber(v) ? [v, v, v] : toVector3(v, 1, isNumber);
  // Of three, the first two count even if the last one is not a number.
  const [x, y] = Array.isArray(v) && v.length === 3 ? v : [];
  const used = factors ?? (isNumber(x) && isNumber(y) ? [x, y] : undefined);
  used?.forEach((value, i) => {
    // Infinity times zero is not a number.
    for (let row = 0; row < 3; row++) matrix[row]![i]! *= value;
  });
  if (!factors && !isSilent(v)) warn(`Unable to convert scale(${print(v)}) parameter to a number, a vec3 or vec2 of numbers or a number`);
  return { type: 'multmatrix', matrix };
});

operation('mirror', ['v'], ([v], { warn }) => {
  const matrix = identity();
  const normal = toVector3(v, 0, isNumber);
  if (!normal && !isSilent(v)) warn(`Unable to convert mirror(${print(v)}) parameter to a vec3 or vec2 of numbers`);
  const axis = normal ?? [1, 0, 0];
  const square = axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2];
  if (square > 0) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) matrix[i]![j]! -= (2 * axis[i]! * axis[j]!) / square;
  }
  return { type: 'multmatrix', matrix };
});

/** A rotation by an angle around an axis. */
function rotationAround(angle: number, axis: Vector3): number[][] | undefined {
  const length = Math.hypot(...axis);
  if (!(length > 0)) return undefined;
  const [x, y, z] = axis.map((value) => value / length) as Vector3;
  const [s, c] = [sin(angle), cos(angle)];
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

operation('rotate', ['a', 'v'], ([a, v], { warn }) => {
  let rotation: number[][] | undefined;
  if (Array.isArray(a)) {
    // An angle for each axis, x first.
    const angles: Vector3 = [0, 0, 0];
    let last = 0;
    for (let i = 2; i >= 0; i--) {
      // What is not a number gets the value of the next angle, as it happens.
      const angle = a[i];
      if (isNumber(angle)) last = angle;
      if (i < a.length) angles[i] = last;
    }
    const isFine = a.length <= 3 && a.every(isFiniteNumber);
    if (!isFine) warn(`Problem converting rotate(a=${print(a)}${v === undefined ? '' : `, v=${print(v)}`}) parameter`);
    else if (v !== undefined) warn(`When parameter a is supplied as vector, v is ignored rotate(a=${print(a)}, v=${print(v)})`);
    const [[sx, cx], [sy, cy], [sz, cz]] = angles.map((angle) => [sin(angle), cos(angle)]) as [Vector2, Vector2, Vector2];
    rotation = [
      [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
      [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
      [-sy, sx * cy, cx * cy],
    ];
    if (!angles.every(Number.isFinite)) rotation = rotation.map((row) => row.map(() => NaN));
  } else if (isFiniteNumber(a)) {
    const axis = v === undefined ? ([0, 0, 1] as Vector3) : toVector3(v, 0, isNumber);
    if (!axis && !isSilent(v)) warn(`Problem converting rotate(..., v=${print(v)}) parameter`);
    rotation = rotationAround(a, axis ?? (isSilent(v) ? [0, 0, 0] : [0, 0, 1]));
  } else {
    warn(`Problem converting rotate(a=${print(a)}${a === undefined || v === undefined ? '' : `, v=${print(v)}`}) parameter`);
  }
  const matrix = identity();
  rotation?.forEach((row, i) => row.forEach((value, j) => (matrix[i]![j] = value)));
  return { type: 'multmatrix', matrix };
});

operation('multmatrix', ['m'], ([m]) => {
  const matrix = identity();
  if (Array.isArray(m)) {
    m.slice(0, 4).forEach((row, i) => {
      if (Array.isArray(row)) row.slice(0, 4).forEach((value, j) => isNumber(value) && (matrix[i]![j] = value));
    });
    const w = matrix[3]![3]!;
    if (w !== 1) matrix.forEach((row) => row.forEach((value, j) => (row[j] = value / w)));
  }
  return { type: 'multmatrix', matrix };
});

operation('resize', ['newsize', 'auto', 'convexity'], ([newsize, auto, convexity]) => {
  const pick = <T>(value: Value, convert: (v: Value) => T) => [0, 1, 2].map((i) => convert(Array.isArray(value) ? value[i] : undefined)) as [T, T, T];
  return {
    type: 'resize',
    size: pick(newsize, (v) => (isNumber(v) ? v : 0)),
    auto: Array.isArray(auto) ? pick(auto, isOn) : [auto === true, auto === true, auto === true],
    convexity: toCount(convexity, 0),
  };
});

// ---- Colour

operation('color', ['c', 'alpha'], ([c, alpha], { warn }) => {
  let color = [-1, -1, -1, -1];
  if (Array.isArray(c)) {
    color = [0, 1, 2, 3].map((i) => {
      if (i >= c.length) return 1;
      const value = isNumber(c[i]) ? (c[i] as number) : 0;
      if (value < 0 || value > 1) warn(`color() expects numbers between 0.0 and 1.0. Value of ${value.toFixed(1)} is out of range`);
      return value;
    });
  } else if (typeof c === 'string') {
    const parsed = parseColor(c);
    if (parsed) color = parsed;
    else warn(`Unable to parse color ${print(c)}`);
  }
  if (isNumber(alpha)) {
    if (alpha < 0 || alpha > 1) warn(`color() expects alpha between 0.0 and 1.0. Value of ${alpha.toFixed(1)} is out of range`);
    color[3] = alpha;
  }
  return { type: 'color', color };
});

// ---- Between 2D and 3D

operation('offset', ['r', 'delta', 'chamfer'], ([r, delta, chamfer], context) => {
  const smoothness = getSmoothness(context);
  if (isNumber(r)) {
    if (isNumber(delta)) context.warn('Ignoring "delta" argument as "r" is defined too.');
    return { type: 'offset', radius: r, chamfer: false, smoothness };
  }
  if (isNumber(delta)) return { type: 'offset', delta, chamfer: chamfer === true, smoothness };
  return { type: 'offset', radius: 1, chamfer: false, smoothness };
});

operation('projection', ['cut', 'convexity'], ([cut, convexity]) => ({
  type: 'projection',
  cut: cut === true,
  convexity: toCount(convexity, 0),
}));

operation('linear_extrude', ['height', 'v', 'scale', 'center', 'twist', 'slices', 'segments', 'convexity', 'h'], (args, context) => {
  const { warn, error } = context;
  const [height, v, scale, center, twist, slices, segments, convexity, h] = args;
  const smoothness = getSmoothness(context);
  if (height !== undefined && h !== undefined) warn('Specified both "height" and "h"');
  const given = height ?? h;
  if (given !== undefined && !isFiniteNumber(given)) error('height when specified should be a number.', false);
  let length = isFiniteNumber(given) ? given : undefined;

  let direction: Vector3 | undefined;
  if (v !== undefined) {
    const vector = Array.isArray(v) && v.length === 3 && v.every(isFiniteNumber) ? (v as Vector3) : undefined;
    if (vector) {
      const size = Math.hypot(...vector);
      const wanted = length ?? size;
      // It cannot go down.
      const path = vector.map((value, i) => {
        const part = size > 0 ? (value / size) * wanted : 0;
        return i === 2 ? Math.max(0, part) : part;
      }) as Vector3;
      length = Math.hypot(...path);
      if (path[0] !== 0 || path[1] !== 0) direction = path.map((value) => value / length!) as Vector3;
    } else {
      error('v when specified should be a 3d vector.', false);
    }
  }

  let factors: Vector2 = [1, 1];
  if (isFiniteNumber(scale)) factors = [scale, scale];
  else if (Array.isArray(scale) && scale.length === 2 && scale.every(isFiniteNumber)) factors = scale as Vector2;
  else if (scale !== undefined) warn(`linear_extrude(..., scale=${print(scale)}) could not be converted`);
  const whole = (name: string, value: Value, least: number): number | undefined => {
    if (isFiniteNumber(value)) return Math.max(least, Math.trunc(value));
    if (isNumber(value)) warn(`linear_extrude(..., ${name}=${print(value)}) argument cannot be infinite or nan`);
    else if (value !== undefined) warn(`linear_extrude(..., ${name}=${print(value)}) Invalid type: expected number, found ${typeName(value)}`);
    return undefined;
  };
  return {
    type: 'linear_extrude',
    height: Math.max(0, length ?? 100),
    direction,
    center: isOn(center),
    twist: isFiniteNumber(twist) ? twist : 0,
    slices: whole('slices', slices, 1),
    segments: whole('segments', segments, 0),
    scale: factors.map((factor) => Math.max(0, factor)) as Vector2,
    convexity: toCount(convexity, 1),
    smoothness,
  };
});

operation('rotate_extrude', ['angle', 'start', 'convexity', 'a'], ([angle, start, convexity, a], context) => {
  const smoothness = getSmoothness(context);
  if (angle !== undefined && a !== undefined) context.warn('Specified both "angle" and "a"');
  const wanted = angle ?? a;
  const given = isFiniteNumber(wanted) ? wanted : undefined;
  if (given === undefined && !isFiniteNumber(start) && smoothness.fn % 2 === 1) {
    context.deprecate(
      'In future releases, rotational extrusion without "angle" will start at zero, the +X axis.  Set start=180 to explicitly start on the -X axis.',
      false,
    );
  }
  return {
    type: 'rotate_extrude',
    angle: given === undefined || Math.abs(given) >= 360 ? 360 : given,
    start: isFiniteNumber(start) ? start : given === undefined ? 180 : 0,
    convexity: toCount(convexity, 2),
    smoothness,
  };
});

