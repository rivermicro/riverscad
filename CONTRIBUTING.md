# Working on RiverSCAD

```sh
npm install
npm run build      # fetches the pinned fonts, then builds src/ -> dist/
npm run watch       # rebuild on change
npm run typecheck
npm test
npm run package    # typecheck, test, and build riverscad-<version>.vsix
```

Raise `version` in `package.json` before packaging a new release, so that VS Code sees it as
an update.

`npm run compare` runs over 1,600 models through our engine and through OpenSCAD's, and reports
where the shapes differ. Use it after changes to the engine. The first time, it downloads
OpenSCAD's engine and the models into `vendor/`; neither is committed or packaged.
To include your own models:

```sh
npm run compare -- --models ~/models --library ~/openscad
```

The others compare parts of the engine, or more than shapes:

| Command | Compares |
|---|---|
| `npm run compare:parser` | Syntax trees and syntax errors |
| `npm run compare:language` | Messages and CSG |
| `npm run compare:app` | All that the preview gets: colours, `#` and `%`, messages, parameters, exports |
| `npm run compare -- --candidate ./own-exports.mjs` | Shapes, and exported files when OpenSCAD reads them |

Your models are only read, and stay on your computer. The other options are described at the
top of `test/compare/run.mjs`.

The fonts are downloaded at build time into `vendor/` (pinned version, SHA-256 checked) and
copied into `dist/`; they are not committed to the repo. The
Manifold geometry library comes with `npm install`. See `scripts/fetch-vendor.js` and
`third_party/` for provenance and licences.

Press `F5` in VS Code (with this folder open) to launch an Extension Development Host,
open `examples/demo.scad`, and run **RiverSCAD: Open Preview to the Side**
(`Ctrl+K V` / `Cmd+K V`).

## How it is built

- [doc/phase-2.md](doc/phase-2.md): the engine, and how we know that it is right
- [doc/differences.md](doc/differences.md): where it differs from OpenSCAD

The engine is written from the manual, public file format specifications and what OpenSCAD can be seen
to do. Please do not copy or translate OpenSCAD's source code into it.

## Releases

1. Raise `version` in `package.json` and `package-lock.json`, and describe the changes in
   [CHANGELOG.md](CHANGELOG.md).
2. `npm run package`, and try the `.vsix` in VS Code.
3. Upload it at https://marketplace.visualstudio.com/manage, or run `npx vsce publish --no-dependencies`.

We work in the private repository `rivermicro/vscode-scad`. The public one is `rivermicro/riverscad`. For
each release it gets the same files, without our history, the paid version (`pro/`) and our plans
(`doc/plan.md` and `doc/licensing-plan.md`). The GPL asks for that: whoever has the extension must be able to get the source
code it was built from. The pictures on the Marketplace come from its main branch too, so update it before
you publish.

## Contributions

Reports and ideas are welcome. Please ask before you write code: parts of RiverSCAD will also be used in a
paid version under another licence, and we can only take code whose author agrees to that in writing.
