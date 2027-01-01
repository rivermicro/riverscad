// The models to compare engines on. They are third-party test data: downloaded at a
// pinned version into vendor/, and neither committed nor packaged.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import vendor from '../../scripts/fetch-vendor.js';

export const root = fileURLToPath(new URL('../../', import.meta.url));

const PINNED = {
  // OpenSCAD's own tests and examples, as of the engine build that we use.
  openscad: {
    repository: 'openscad/openscad',
    commit: '7a2053ed9cef679a77c148e149fb51ce118c4016',
    sha256: '6a21804871bd3922c0ae49fa567572f842c6023f7a4be65f2a37011cd49996a0',
    keep: /^(tests\/data|examples)\//,
    models: /^(tests\/data|examples)\/.*\.scad$/,
  },
  // Its tests check themselves with assert(), and use nearly all of the language.
  bosl2: {
    repository: 'BelfrySCAD/BOSL2',
    commit: 'e3d33174a6c971cccd78fd3d7913c18387b89a43',
    sha256: '9d2a0266ac9adf2444043c8e4e99375f6b436de429a61969ed9a37aaab0beb40',
    keep: /^([^/]+\.scad|(tests|examples)\/.*\.(scad|scadtest))$/,
    models: /^(tests|examples)\/.*\.scad$/,
    /** Files that no other file refers to. Leaving them out saves time. */
    alone: /^tests\//,
    /** Models say `include <BOSL2/std.scad>`. */
    prefix: 'BOSL2/',
  },
};

// What models may refer to. Keeps big unrelated files out when comparing a user's folder.
const USED = /\.(scad|csg|stl|off|obj|amf|3mf|svg|dxf|json|png|dat|txt|ttf|otf)$/i;

/** BOSL2 has many small models in one TOML file. Yields [name, source] for each. */
function* unpackTests(text) {
  const seen = new Map();
  for (const test of text.split(/^\[\[test\]\]\n/m).slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(test)[1].replace(/[^\w.-]+/g, '_');
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    yield [count > 1 ? `${name}-${count}` : name, /^script = '''\n?([\s\S]*?)'''/m.exec(test)[1]];
  }
}

async function fetchPinned(name) {
  const { repository, commit, sha256, keep } = PINNED[name];
  const dir = path.join(root, 'vendor', 'compare', name);
  const stamp = path.join(dir, '.sha256');
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === sha256) return dir;
  fs.rmSync(dir, { recursive: true, force: true });

  const url = `https://codeload.github.com/${repository}/tar.gz/${commit}`;
  console.log(`downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  // The checksum is that of the tar archive, as GitHub may compress it differently one day.
  const tar = zlib.gunzipSync(Buffer.from(await response.arrayBuffer()));
  const actual = crypto.createHash('sha256').update(tar).digest('hex');
  if (actual !== sha256) throw new Error(`checksum mismatch for ${url}: expected ${sha256}, got ${actual}`);
  for (const [entry, content] of vendor.untar(tar)) {
    const file = path.posix.normalize(entry.slice(entry.indexOf('/') + 1));
    if (!keep.test(file) || file.startsWith('..')) continue;
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    if (file.endsWith('.scadtest')) {
      for (const [test, source] of unpackTests(content.toString('utf8'))) {
        fs.writeFileSync(path.join(dir, file.replace(/\.scadtest$/, `--${test}.scad`)), source);
      }
    } else {
      fs.writeFileSync(path.join(dir, file), content);
    }
  }
  fs.writeFileSync(stamp, sha256);
  return dir;
}

const listFiles = (dir) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter((file) => USED.test(file) && !/(^|\/)(node_modules|\.git)\//.test(file))
    .sort();

/** Our own small models for one thing each, many to a file. Each is unpacked to a folder of its own. */
function loadLanguage() {
  const from = fileURLToPath(new URL('language/', import.meta.url));
  const dir = path.join(root, 'out', 'compare', 'language');
  fs.rmSync(dir, { recursive: true, force: true });
  const hash = crypto.createHash('sha256');
  const models = [];
  for (const file of fs.readdirSync(from).sort()) {
    const text = fs.readFileSync(path.join(from, file), 'utf8');
    hash.update(text);
    for (const snippet of text.split(/^\/\/\/\/ /m).slice(1)) {
      const [first, ...others] = snippet.split(/^\/\/== /m);
      const [, name, main] = /^(.*)\n([\s\S]*)/.exec(first);
      const folder = `${file.replace('.scad', '')}/${name.trim()}`;
      const write = (target, content) => {
        fs.mkdirSync(path.join(dir, folder, path.dirname(target)), { recursive: true });
        fs.writeFileSync(path.join(dir, folder, target), content);
      };
      write('model.scad', main);
      models.push(`/models/${folder}/model.scad`);
      for (const other of others) {
        const [, target, content] = /^(.*)\n([\s\S]*)/.exec(other);
        write(target.trim(), content);
      }
    }
  }
  return { name: 'language', version: hash.digest('hex'), mounts: [{ dir, mount: '/models/', alone: /\/model\.scad$/ }], libraries: ['/models'], models };
}

/**
 * A corpus has the folders to put in the engine's file system and the models in them.
 * `version` is undefined if the files can change.
 */
export async function loadCorpus(name) {
  if (name === 'language') return loadLanguage();
  const pinned = PINNED[name];
  if (!pinned) throw new Error(`unknown corpus "${name}"; there are: ${Object.keys(PINNED).join(', ')}`);
  const dir = await fetchPinned(name);
  const mount = `/models/${pinned.prefix ?? ''}`;
  const models = listFiles(dir).filter((file) => pinned.models.test(file));
  return { name, version: pinned.sha256, mounts: [{ dir, mount, alone: pinned.alone }], libraries: ['/models'], models: models.map((m) => mount + m) };
}

/** A folder of the user's own models, and the library folders they need. */
export function ownModels(dir, libraryDirs) {
  for (const folder of [dir, ...libraryDirs]) {
    if (!fs.existsSync(folder)) throw new Error(`there is no folder ${folder}`);
  }
  const libraries = libraryDirs.map((_, i) => `/libraries/${i}`);
  return {
    name: 'own models',
    mounts: [{ dir, mount: '/models/' }, ...libraryDirs.map((lib, i) => ({ dir: lib, mount: `${libraries[i]}/` }))],
    libraries,
    models: listFiles(dir).flatMap((file) => (file.endsWith('.scad') ? [`/models/${file}`] : [])),
  };
}

/** Reads a corpus. Returns a function that gives the files for one model, by path in the engine's file system. */
export function readFiles({ mounts, libraries }) {
  const shared = new Map();
  const alone = new Map();
  for (const { dir, mount, alone: pattern } of mounts) {
    for (const file of listFiles(dir)) {
      (pattern?.test(file) ? alone : shared).set(mount + file, fs.readFileSync(path.join(dir, file)));
    }
  }
  const filesFor = (model) => ({ files: alone.has(model) ? new Map([...shared, [model, alone.get(model)]]) : shared, libraries });
  return (name) => filesFor(name.replace(/~\d+$/, '')); // see variantOf in mutate.mjs
}

export const corpusNames = Object.keys(PINNED);
