// OpenSCAD's engine, which the comparisons measure ours against. It is a WebAssembly build that
// the OpenSCAD project publishes, under the GPL. It is downloaded at a pinned version into
// vendor/, and neither committed nor packaged.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import vendor from '../../scripts/fetch-vendor.js';

const dir = fileURLToPath(new URL('../../vendor/openscad', import.meta.url));

export const scriptFile = path.join(dir, 'openscad.js');
export const wasmFile = path.join(dir, 'openscad.wasm');

export const fetchOpenSCAD = () =>
  vendor.fetchPackage({
    dir,
    url: 'https://files.openscad.org/snapshots/OpenSCAD-2026.01.02.wasm30346-WebAssembly-web.zip',
    sha256: '390b86b441b2fe8649e7acadf8267b359c6899c28af205625aaff160fcb9792b',
    entries: unzip,
    files: [scriptFile, wasmFile].map((file) => path.basename(file)),
  });

/** Yields [name, content] for each file in a (non-zip64) zip archive. */
function* unzip(zip) {
  const eocd = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (eocd < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const skip = zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    yield [name, method === 0 ? raw : zlib.inflateRawSync(raw)];
    p += 46 + nameLen + skip;
  }
}
