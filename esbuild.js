// Build script.
//
//   node esbuild.js              dev build (readable, with sourcemaps)
//   node esbuild.js --watch      dev build, rebuild on change
//   node esbuild.js --production  minified, no sourcemaps
//
// Produces into dist/:
//   extension.js      extension host bundle (CommonJS, external: vscode)
//   webview.js        webview UI bundle (IIFE), includes the engine client
//   webview.css       its styles
//   engine-worker.js  the engine, which client.ts runs in a Worker (ESM)
//   manifold.wasm     the Manifold geometry library     (copied from node_modules/, third-party)
//   fonts/            the fonts for text()              (copied from vendor/, third-party)

const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');
const { fetchVendor, fonts } = require('./scripts/fetch-vendor');

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const distDir = path.join(__dirname, 'dist');

const common = {
  bundle: true,
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions[]} */
const builds = [
  {
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'extension.ts')],
    outfile: path.join(distDir, 'extension.js'),
    platform: 'node',
    format: 'cjs',
    external: ['vscode'],
  },
  {
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'webview', 'main.ts')],
    outfile: path.join(distDir, 'webview.js'),
    platform: 'browser',
    format: 'iife',
  },
  {
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'webview', 'preview.css')],
    outfile: path.join(distDir, 'webview.css'),
  },
  {
    ...common,
    entryPoints: [path.join(__dirname, 'src', 'engine', 'worker.ts')],
    outfile: path.join(distDir, 'engine-worker.js'),
    platform: 'browser',
    format: 'esm',
    // The Manifold library only asks for this under Node.
    external: ['node:module'],
  },
];

function copyVendor() {
  const fontDir = path.join(distDir, 'fonts');
  fs.mkdirSync(fontDir, { recursive: true });
  for (const name of fonts.files) fs.copyFileSync(path.join(fonts.dir, name), path.join(fontDir, name));
  fs.copyFileSync(path.join(__dirname, 'node_modules', 'manifold-3d', 'manifold.wasm'), path.join(distDir, 'manifold.wasm'));
}

async function main() {
  await fetchVendor();
  // Everything in dist/ gets packaged, so leave nothing behind from older builds.
  if (production) fs.rmSync(distDir, { recursive: true, force: true });
  copyVendor();

  if (watch) {
    const contexts = await Promise.all(builds.map((b) => esbuild.context(b)));
    await Promise.all(contexts.map((c) => c.watch()));
    console.log('watching for changes...');
    return;
  }

  await Promise.all(builds.map((b) => esbuild.build(b)));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
