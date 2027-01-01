// Reads PNG images, as far as surface() needs them: how bright each pixel is.

import { inflate } from './zip.ts';

export interface Image {
  width: number;
  height: number;
  /** From 0 to 255, row by row from the top. */
  brightness: Float64Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Interlaced images come in seven passes. Each has pixels from a place on, at a distance from each other. */
const PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** More than this would take longer than anyone waits. */
const MAX_PIXELS = 100_000_000;

export const isPng = (content: Uint8Array): boolean => SIGNATURE.every((byte, i) => content[i] === byte);

/** Throws an error if the image is damaged. */
export async function readPng(content: Uint8Array): Promise<Image> {
  const view = new DataView(content.buffer, content.byteOffset, content.byteLength);
  const data: Uint8Array[] = [];
  let header: DataView | undefined;
  let palette = new Uint8Array(0);
  for (let at = SIGNATURE.length; at + 12 <= content.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...content.subarray(at + 4, at + 8));
    const body = content.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR' && length >= 13) header = new DataView(content.buffer, content.byteOffset + at + 8, 13);
    else if (type === 'PLTE') palette = body.slice();
    else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') break;
    at += length + 12;
  }
  if (!header) throw new Error('there is no header');
  const [width, height, depth, kind] = [header.getUint32(0), header.getUint32(4), header.getUint8(8), header.getUint8(9)];
  const channels = CHANNELS[kind];
  if (!width || !height || !channels || ![1, 2, 4, 8, 16].includes(depth)) throw new Error('the header is wrong');
  if (width * height > MAX_PIXELS) throw new Error('the image is too big');
  const bytes = await inflate(new Uint8Array(await new Blob(data as BlobPart[]).arrayBuffer()), 'deflate');

  const brightness = new Float64Array(width * height);
  const bitsPerPixel = channels * depth;
  const passes = header.getUint8(12) ? PASSES : [[0, 0, 1, 1] as const];
  let at = 0;
  for (const [left, top, dx, dy] of passes) {
    const columns = Math.ceil((width - left) / dx);
    const rows = Math.ceil((height - top) / dy);
    if (columns <= 0 || rows <= 0) continue;
    const length = Math.ceil((columns * bitsPerPixel) / 8);
    if (at + rows * (length + 1) > bytes.length) throw new Error('data is missing');
    let above: Uint8Array = new Uint8Array(length);
    for (let row = 0; row < rows; row++) {
      const line = bytes.subarray(at + 1, at + 1 + length);
      undoFilter(bytes[at]!, line, above, Math.max(1, bitsPerPixel >> 3));
      const sample = (i: number) => {
        if (depth === 16) return line[i * 2]!; // the lower half makes no difference that could be seen
        if (depth === 8) return line[i]!;
        const value = (line[(i * depth) >> 3]! >> (8 - depth - ((i * depth) & 7))) & ((1 << depth) - 1);
        return kind === 3 ? value : (value * 255) / ((1 << depth) - 1);
      };
      for (let column = 0; column < columns; column++) {
        const place = (top + row * dy) * width + left + column * dx;
        if (kind === 3) brightness[place] = mix(palette[sample(column) * 3] ?? 0, palette[sample(column) * 3 + 1] ?? 0, palette[sample(column) * 3 + 2] ?? 0);
        else if (channels < 3) brightness[place] = sample(column * channels);
        else brightness[place] = mix(sample(column * channels), sample(column * channels + 1), sample(column * channels + 2));
      }
      above = line;
      at += length + 1;
    }
  }
  return { width, height, brightness };
}

/** How bright a colour looks. */
const mix = (red: number, green: number, blue: number): number => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

/** Lines are stored as differences from what is to the left or above. */
function undoFilter(filter: number, line: Uint8Array, above: Uint8Array, distance: number): void {
  if (filter > 4) throw new Error('data is damaged');
  if (filter === 0) return;
  for (let i = 0; i < line.length; i++) {
    const a = i >= distance ? line[i - distance]! : 0;
    const b = above[i]!;
    if (filter === 1) line[i]! += a;
    else if (filter === 2) line[i]! += b;
    else if (filter === 3) line[i]! += (a + b) >> 1;
    else {
      const c = i >= distance ? above[i - distance]! : 0;
      const [da, db, dc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      line[i]! += da <= db && da <= dc ? a : db <= dc ? b : c;
    }
  }
}
