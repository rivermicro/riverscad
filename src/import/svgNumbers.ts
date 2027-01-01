// The numbers, lengths and transformations in the attributes of SVG files.

/** Columns of two: where the x and the y axis go, and the offset. */
export type Transform = [number, number, number, number, number, number];
export type Point = [number, number];

const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const WHOLE_NUMBER = new RegExp(`^${NUMBER}$`);
/** Minified files leave out what separates numbers where they can, as in `1-.5.5`. */
const JOINED_NUMBERS = new RegExp(`^(?:${NUMBER})+$`);
const LENGTH = new RegExp(`^\\s*(${NUMBER})\\s*([a-zA-Z]+|%)?\\s*$`);

const toFinite = (text: string): number => (Number.isFinite(Number(text)) ? Number(text) : 0);

/** Anything else than a plain number counts as zero, also if it has a unit. */
export const toNumber = (text: string | undefined): number => (text !== undefined && WHOLE_NUMBER.test(text) ? toFinite(text) : 0);

/** Undefined stands for what is not a number. */
export function readNumbers(text: string): (number | undefined)[] {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .flatMap((part) => (JOINED_NUMBERS.test(part) ? part.match(new RegExp(NUMBER, 'g'))!.map(toFinite) : [undefined]));
}

export function readLength(text: string | undefined): { value: number; unit: string } | undefined {
  const match = LENGTH.exec(text ?? '');
  return match ? { value: toFinite(match[1]!), unit: match[2] ?? '' } : undefined;
}

// ---- Transformations

export const IDENTITY: Transform = [1, 0, 0, 1, 0, 0];

/** Does `second` first. */
export function combine([a, b, c, d, e, f]: Transform, second: Transform): Transform {
  const [g, h, i, j, k, l] = second;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

export const transformPoint = ([a, b, c, d, e, f]: Transform, [x, y]: Point): Point => [a * x + c * y + e, b * x + d * y + f];

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Undefined if the number of arguments is wrong. */
const FUNCTIONS: Record<string, (args: number[]) => Transform | undefined> = {
  matrix: (args) => (args.length === 6 ? (args as Transform) : undefined),
  translate: ([x, y = 0, ...rest]) => (x === undefined || rest.length ? undefined : [1, 0, 0, 1, x, y]),
  scale: ([x, y = x, ...rest]) => (x === undefined || rest.length ? undefined : [x, 0, 0, y!, 0, 0]),
  rotate: ([angle, x, y, ...rest]) => {
    if (angle === undefined || (x !== undefined && y === undefined) || rest.length) return undefined;
    const [sin, cos] = [Math.sin(toRadians(angle)), Math.cos(toRadians(angle))];
    const turn: Transform = [cos, sin, -sin, cos, 0, 0];
    return x === undefined ? turn : combine(combine([1, 0, 0, 1, x, y!], turn), [1, 0, 0, 1, -x, -y!]);
  },
  skewX: ([angle, ...rest]) => (angle === undefined || rest.length ? undefined : [1, 0, Math.tan(toRadians(angle)), 1, 0, 0]),
  skewY: ([angle, ...rest]) => (angle === undefined || rest.length ? undefined : [1, Math.tan(toRadians(angle)), 0, 1, 0, 0]),
};

/** Leaves out functions that are not valid. */
export function readTransform(text: string | undefined): Transform {
  let result = IDENTITY;
  for (const [, name, list] of (text ?? '').matchAll(/([a-zA-Z]+)\s*\(([^)]*)/g)) {
    const args = readNumbers(list!);
    const isKnown = Object.hasOwn(FUNCTIONS, name!) && !args.includes(undefined);
    const transform = isKnown ? FUNCTIONS[name!]!(args as number[]) : undefined;
    if (transform) result = combine(result, transform);
  }
  return result;
}

// ---- Fitting a view box into its place

/** How far to move and scale what is in a view box. */
export interface Fit {
  scale: Point;
  offset: Point;
}

const PLACES: Record<string, number> = { Min: 0, Mid: 0.5, Max: 1 };

export function fitViewBox([width, height]: Point, [boxWidth, boxHeight]: Point, aspect: string | undefined): Fit {
  const scale: Point = [width / boxWidth, height / boxHeight];
  const words = (aspect ?? '').trim().replace(/^defer\s+/, '');
  if (/^none(\s+(meet|slice))?$/.test(words)) return { scale, offset: [0, 0] };
  const [, x = 'Mid', y = 'Mid', how] = /^x(Min|Mid|Max)Y(Min|Mid|Max)(?:\s+(meet|slice))?$/.exec(words) ?? [];
  const even = how === 'slice' ? Math.max(...scale) : Math.min(...scale);
  return { scale: [even, even], offset: [(width - boxWidth * even) * PLACES[x]!, (height - boxHeight * even) * PLACES[y]!] };
}

/** The place and the size of a view box, if it has a valid one. */
export function readViewBox(text: string | undefined): [number, number, number, number] | undefined {
  const numbers = readNumbers(text ?? '');
  if (numbers.length !== 4 || numbers.includes(undefined)) return undefined;
  const box = numbers as [number, number, number, number];
  return box[2] >= 0 && box[3] >= 0 ? box : undefined;
}
