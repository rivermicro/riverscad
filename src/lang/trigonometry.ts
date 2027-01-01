// OpenSCAD works in degrees, and gives exact results where there are any: sin(30) is 0.5.

const SQRT3 = Math.sqrt(3);
const toRadians = (degrees: number) => degrees * (Math.PI / 180);
const toDegrees = (radians: number) => radians * (180 / Math.PI);

// JavaScript leaves it to the engine how exact these are, so that models could differ
// between versions of VS Code. These are the usual formulas, for angles up to 45 degrees.
//
// Constants and formulas from FreeBSD's msun:
//   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//   Developed at SunSoft, a Sun Microsystems, Inc. business.
//   Permission to use, copy, modify, and distribute this software is freely granted,
//   provided that this notice is preserved.

function sinOf(x: number): number {
  const z = x * x;
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * 2.75573137070700676789e-6) + z * (z * z) * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10);
  return x + z * x * (-1.66666666666666324348e-1 + z * r);
}

function cosOf(x: number): number {
  const z = x * x;
  const zz = z * z;
  const r =
    z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * 2.48015872894767294178e-5)) +
    zz * zz * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11));
  const half = 0.5 * z;
  const w = 1 - half;
  return w + (1 - w - half + z * r);
}

/** For angles up to 45 degrees. */
const smallSin = (x: number) => (x === 30 ? 0.5 : sinOf(toRadians(x)));
const smallCos = (x: number) => (x === 30 ? SQRT3 / 2 : x === 45 ? Math.SQRT1_2 : cosOf(toRadians(x)));
const quarterSin = (x: number) => (x < 45 ? smallSin(x) : x === 45 ? Math.SQRT1_2 : smallCos(90 - x));

const wrap = (x: number) => (x >= 0 && x < 360 ? x : isTooLarge(x) ? NaN : x - Math.floor(x / 360) * 360);
/** Numbers of this size are too far apart to say anything about an angle. */
const isTooLarge = (x: number) => Math.abs(x) >= 360 * 2 ** 52;

export function sin(degrees: number): number {
  let x = wrap(degrees);
  const negative = x >= 180;
  if (negative) x -= 180;
  if (x > 90) x = 180 - x;
  const result = quarterSin(x);
  return negative ? -result : result;
}

export function cos(degrees: number): number {
  let x = wrap(degrees);
  let negative = x >= 180;
  if (negative) x -= 180;
  if (x > 90) {
    x = 180 - x;
    negative = !negative;
  }
  const result = x > 45 ? smallSin(90 - x) : smallCos(x);
  return negative ? -result : result;
}

export function tan(degrees: number): number {
  if (isTooLarge(degrees)) return NaN;
  let x = degrees >= 0 && degrees < 180 ? degrees : degrees - Math.floor(degrees / 180) * 180;
  const negative = x > 90;
  if (negative) x = 180 - x;
  let result: number;
  if (x === 0) {
    // Goes up to infinity at 90 degrees, and comes from minus infinity at 270.
    return Math.abs(Math.floor(degrees / 180)) % 2 === 0 ? 0 : -0;
  } else if (x === 30) result = Math.sqrt(1 / 3);
  else if (x === 45) result = 1;
  else if (x === 60) result = SQRT3;
  else if (x === 90) result = Math.abs(Math.floor(degrees / 180)) % 2 === 0 ? Infinity : -Infinity;
  else result = Math.tan(toRadians(x));
  return negative ? -result : result;
}

/** Takes a round angle if it gives exactly the same value. */
function toAngle(radians: number, isRight: (degrees: number) => boolean): number {
  const degrees = toDegrees(radians);
  const rounded = Math.round(degrees);
  return rounded !== degrees && Math.abs(rounded - degrees) < 1e-9 && isRight(rounded) ? rounded : degrees;
}

export const asin = (x: number): number => toAngle(Math.asin(x), (degrees) => sin(degrees) === x);
export const acos = (x: number): number => toAngle(Math.acos(x), (degrees) => cos(degrees) === x);
export const atan = (x: number): number => toAngle(Math.atan(x), (degrees) => tan(degrees) === x);
export function atan2(y: number, x: number): number {
  const degrees = toDegrees(Math.atan2(y, x));
  const rounded = Math.round(degrees);
  return Math.abs(degrees - rounded) < 3e-14 ? rounded : degrees;
}
