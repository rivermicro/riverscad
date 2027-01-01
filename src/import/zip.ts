// Reads zip archives.

export type Archive = Map<string, Uint8Array>;

const END = 0x06054b50;
const ENTRY = 0x02014b50;
/** The same as the end for big archives, and where it is. Many programs always write it. */
const BIG_END = 0x06064b50;
const BIG_LOCATOR = 0x07064b50;
/** Stands for a number that is elsewhere, as it may need 64 bits. */
const ELSEWHERE = 0xffffffff;

export const isZip = (content: Uint8Array): boolean => content[0] === 0x50 && content[1] === 0x4b && content[2]! < 8;

/** Unpacks the files of which the name fits. */
export async function unzip(content: Uint8Array, pattern: RegExp): Promise<Archive> {
  const view = new DataView(content.buffer, content.byteOffset, content.byteLength);
  // The list of files is found from the end. Only a comment can come after it.
  let end = content.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('not a zip archive');
  const getLong = (at: number) => Number(view.getBigUint64(at, true));
  let count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (at === ELSEWHERE && end >= 20 && view.getUint32(end - 20, true) === BIG_LOCATOR) {
    const bigEnd = getLong(end - 12);
    if (bigEnd + 56 > content.length || view.getUint32(bigEnd, true) !== BIG_END) throw new Error('the zip archive is damaged');
    count = getLong(bigEnd + 32);
    at = getLong(bigEnd + 48);
  }
  const files: Archive = new Map();
  for (let i = 0; i < count; i++) {
    if (at + 46 > content.length || view.getUint32(at, true) !== ENTRY) throw new Error('the zip archive is damaged');
    const method = view.getUint16(at + 10, true);
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true)) as [number, number, number];
    const name = new TextDecoder().decode(content.subarray(at + 46, at + 46 + nameLength));
    // The first of these is the unpacked size, which does not matter.
    const numbers = [24, 20, 42].map((offset) => view.getUint32(at + offset, true));
    let extra = at + 46 + nameLength;
    const extraEnd = extra + extraLength;
    for (; extra + 4 <= extraEnd; extra += 4 + view.getUint16(extra + 2, true)) {
      if (view.getUint16(extra, true) !== 1) continue;
      let place = extra + 4;
      for (let k = 0; k < 3; k++) {
        if (numbers[k] !== ELSEWHERE || place + 8 > extraEnd) continue;
        numbers[k] = getLong(place);
        place += 8;
      }
    }
    const [, size, start] = numbers as [number, number, number];
    at = extraEnd + commentLength;
    if (!pattern.test(name)) continue;
    if (start + 30 > content.length) throw new Error('the zip archive is damaged');
    const first = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    const packed = content.subarray(first, first + size);
    if (method !== 0 && method !== 8) throw new Error('the zip archive has an unknown compression');
    files.set(name, method === 0 ? packed : await inflate(packed, 'deflate-raw'));
  }
  return files;
}

/** Throws an error if the data is damaged. */
export async function inflate(packed: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const stream = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new Error('the compressed data is damaged');
  }
}
