// Writes zip archives.

/** Makes a zip archive of text files. */
export async function zip(files: [name: string, text: string][]): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [fileName, text] of files) {
    const name = encoder.encode(fileName);
    const content = encoder.encode(text);
    const packed = await deflate(content);
    // The fields that the local and the central header have in common.
    const common = [u16(20), u16(0), u16(8), u16(0), u16(0x21), u32(crc32(content)), u32(packed.length), u32(content.length), u16(name.length), u16(0)];
    const local = concat([u32(0x04034b50), ...common, name, packed]);
    directory.push(concat([u32(0x02014b50), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    body.push(local);
    offset += local.length;
  }
  const central = concat(directory);
  const count = u16(files.length);
  const end = concat([u32(0x06054b50), u16(0), u16(0), count, count, u32(central.length), u32(offset), u16(0)]);
  return concat([...body, central, end]);
}

const u16 = (v: number) => Uint8Array.of(v, v >>> 8);
const u32 = (v: number) => Uint8Array.of(v, v >>> 8, v >>> 16, v >>> 24);

function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function crc32(data: Uint8Array): number {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}
