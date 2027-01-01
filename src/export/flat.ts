// Writes flat shapes as SVG and DXF.

import { boundsOfOutlines, type Outline } from '../geometry/outlines.ts';
import { toNumberText as n } from './mesh.ts';

export type FlatFormat = 'svg' | 'dxf';

export const writeFlat = (format: FlatFormat, outlines: Outline[]): Uint8Array => new TextEncoder().encode(format === 'svg' ? writeSvg(outlines) : writeDxf(outlines));

/** Only the outlines, as for a cutter. One unit is a millimetre. */
function writeSvg(outlines: Outline[]): string {
  // The y axis points down in SVG.
  const { min, max } = boundsOfOutlines(outlines.map((outline) => outline.map(([x, y]) => [x, -y])));
  const [left, top] = [Math.floor(min[0]) - 1, Math.floor(min[1]) - 1];
  const [width, height] = [Math.ceil(max[0]) + 1 - left, Math.ceil(max[1]) + 1 - top];
  const paths = outlines.map((outline) => `M ${outline.map(([x, y]) => `${n(x)},${n(-y)}`).join(' L ')} z`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}mm" height="${height}mm" viewBox="${left} ${top} ${width} ${height}">
<path d="
${paths.join('\n')}
" stroke="black" fill="none" stroke-width="0.35"/>
</svg>
`;
}

/** DXF is pairs of lines: a code that says what comes, and the value. */
function writeDxf(outlines: Outline[]): string {
  const { min, max } = boundsOfOutlines(outlines);
  const pairs: [number, string | number][] = [
    [0, 'SECTION'], [2, 'HEADER'],
    [9, '$ACADVER'], [1, 'AC1006'],
    [9, '$INSBASE'], [10, 0], [20, 0], [30, 0],
    [9, '$EXTMIN'], [10, n(min[0])], [20, n(min[1])],
    [9, '$EXTMAX'], [10, n(max[0])], [20, n(max[1])],
    [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'TABLES'],
    [0, 'TABLE'], [2, 'LTYPE'], [70, 1], [0, 'LTYPE'], [2, 'CONTINUOUS'], [70, 64], [3, 'Solid line'], [72, 65], [73, 0], [40, 0], [0, 'ENDTAB'],
    [0, 'TABLE'], [2, 'LAYER'], [70, 1], [0, 'LAYER'], [2, '0'], [70, 64], [62, 7], [6, 'CONTINUOUS'], [0, 'ENDTAB'],
    [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'BLOCKS'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
  ]; // prettier-ignore
  for (const outline of outlines) {
    // 70 1: it is closed.
    pairs.push([0, 'LWPOLYLINE'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbPolyline'], [90, outline.length], [70, 1]);
    for (const [x, y] of outline) pairs.push([10, n(x)], [20, n(y)]);
  }
  pairs.push([0, 'ENDSEC'], [0, 'EOF']);
  return pairs.map(([code, value]) => `${String(code).padStart(3)}\n${value}\n`).join('');
}
