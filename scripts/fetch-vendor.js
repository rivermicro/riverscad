// Downloads the pinned third-party files that go into the extension to vendor/.
// Build-time only: the packaged extension never downloads anything.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const vendorDir = path.join(__dirname, '..', 'vendor');

const families = ['Sans', 'Serif', 'Mono'];
const styles = ['Regular', 'Bold', 'Italic', 'BoldItalic'];

const fonts = {
  dir: path.join(vendorDir, 'liberation-fonts'),
  url: 'https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz',
  sha256: '7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0',
  entries: (tgz) => untar(zlib.gunzipSync(tgz)),
  files: families.flatMap((family) => styles.map((style) => `Liberation${family}-${style}.ttf`)),
};

/** Yields [name, content] for each file in a tar archive. */
function* untar(tar) {
  let longName;
  for (let p = 0; p + 512 <= tar.length && tar[p] !== 0; ) {
    const field = (from, to) => tar.toString('utf8', p + from, p + to).replace(/\0.*$/s, '');
    const size = parseInt(field(124, 136), 8);
    const type = field(156, 157);
    const content = tar.subarray(p + 512, p + 512 + size);
    if (type === 'x') {
      // Extra information about the next file, such as a name that is too long for its header.
      longName = /^\d+ path=(.*)$/m.exec(content.toString('utf8'))?.[1];
    } else {
      const prefix = field(345, 500);
      if (type === '0' || type === '') yield [longName ?? (prefix ? `${prefix}/` : '') + field(0, 100), content];
      longName = undefined;
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
}

async function fetchPackage({ dir, url, sha256, entries, files }) {
  const stamp = path.join(dir, '.sha256');
  const current = fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === sha256;
  if (current && files.every((f) => fs.existsSync(path.join(dir, f)))) return;

  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const archive = Buffer.from(await res.arrayBuffer());
  const actual = crypto.createHash('sha256').update(archive).digest('hex');
  if (actual !== sha256) throw new Error(`checksum mismatch for ${url}: expected ${sha256}, got ${actual}`);

  const found = new Map(Array.from(entries(archive), ([name, data]) => [path.posix.basename(name), data]));
  for (const f of files) if (!found.has(f)) throw new Error(`${f} missing from ${url}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir, f), found.get(f));
  fs.writeFileSync(stamp, sha256);
}

const fetchVendor = () => fetchPackage(fonts);

module.exports = { fetchVendor, fetchPackage, untar, fonts };

if (require.main === module) {
  fetchVendor().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
