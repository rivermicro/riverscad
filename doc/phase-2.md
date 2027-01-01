# Phase 2: our own engine

Phase 1 runs OpenSCAD's own engine, compiled to WebAssembly. Phase 2 replaces it with an
engine of our own that contains no OpenSCAD code. This document says in what order, how we
know it is right, and what is still to be decided.

Status: done. Our engine does everything, with [Manifold](#decision-who-does-the-geometry) for
the geometry. OpenSCAD's was removed from the extension in version 0.2.0; only the comparison
scripts still use it. In this document, "today's engine" is OpenSCAD's.

## Summary

- **Replace the language first, the geometry second.** With a library like BOSL2, over 90% of
  the time goes into running the language. Today's engine can do the geometry for our language
  half, so we get most of the speed early, with little risk.
- **Use today's engine as the referee.** Every step is checked by running the same models
  through both engines and comparing.
- **Switch over only when the comparison says so.** Until then the new engine was opt-in.

## Why do it

| | Today | Expected |
|---|---|---|
| Speed with BOSL2 | 0.5-2 s per change | Well under that; see the measurements |
| Engine size | 10.6 MB | About 0.7 MB if we use Manifold |
| Errors | Line only, one syntax error at a time, only while a preview is open | Exact position, several at once, without a preview |
| `#` and `%` | Second run of the whole model | Known from the first run |
| 2D colours | Lost | Kept |
| Licence | GPL, because of the engine | Ours to choose, after the check [below](#ground-rules) |

## Measurements

Taken on 2026-12-31 under Node, on the development machine. Timings in the real preview
differ, so treat them as proportions.

Where today's engine spends its time (ms; best of two runs):

| Model | Language | Everything | Language share |
|---|---|---|---|
| BOSL2, only loading it | 349 | 345 | ~100% |
| BOSL2 rounded box | 532 | 575 | 93% |
| BOSL2 screw | 989 | 1071 | 92% |
| BOSL2 gear | 1839 | 2001 | 92% |
| 400 cubes with holes, no library | 73 | 598 | 12% |
| Two 200-segment spheres, subtracted | 3 | 1590 | ~0% |

So models built on libraries wait for the language, and plain models wait for the geometry.

What we could reach (small experiments, not a working engine):

| Task | Today | Experiment |
|---|---|---|
| Recursive function, `f(22)` | 394 | 2-5 |
| List of 200,000 computed values | ~970 | 8-12 |
| Splitting all of BOSL2 (5.5 MB) into tokens | - | 65-75 |
| 400 cubes with holes | ~575 | 300-360 |
| Two 200-segment spheres, subtracted | ~1590 | 112-120 |
| Hull of ten spheres | ~270 | 15-18 |

The first two lack most of what a real evaluator must do (named arguments, `$` variables,
warnings), so the real gain will be smaller. The last three call Manifold directly. They leave
out writing and reading the result as text, and their spheres are built differently.

The split works: today's engine wrote the gear as CSG, read that back and built it in 120 ms
instead of 1980 ms, with the same number of points and faces.

## Target

The new engine must do what today's engine (2026.01.02, default settings) does for the same
files. That version is the definition, including its odd corners, because existing models
depend on them. Experimental features that are off today stay out.

Kept as they are: the preview, parameter panel, saved sets, colour schemes, Problems panel,
exports and the times shown for previews and renders. They only know the interface in
`src/engine/protocol.ts`.

## Ground rules

- **Written from the manual and from behaviour.** We do not read or port OpenSCAD's source
  code. To find out what it does, we run it.
- **Its test files are test data only.** They are downloaded at a pinned version into
  `vendor/`, like the engine, and never packaged or committed.
- **Nothing in the extension is taken from OpenSCAD's files.** Until 0.9.0 the colour schemes
  were; they have been replaced by our own. What is the same on purpose, so that models and files
  work in both, is known from what OpenSCAD writes: the wording of its messages, and the colour
  `#F9D72C` for uncoloured parts in exported files.
- **No runtime downloads and nothing for users to install**, as in Phase 1.

## Design

```
source files -> parser -> evaluator -> shape tree -> geometry -> mesh -> preview / export
                              |             |
                         log, problems   CSG text (for comparing, and for step 3)
```

- **Parser** (`src/lang/`): keeps the exact position of everything and carries on after a
  syntax error. Parsed files are cached, so an unchanged BOSL2 is read only once.
- **Evaluator**: turns the syntax tree into JavaScript closures and runs those. It must not
  generate JavaScript source, which the webview's security policy forbids.
- **Shape tree**: plain data with colour, `#`/`%` and source position on each node. It is the
  boundary between the two halves.
- **Geometry** (`src/geometry/`): a small interface (union, difference, intersection, hull,
  minkowski, offset, extrude, project), so that what is behind it can be exchanged. Results are
  cached per subtree, so an edit only rebuilds what changed.
- **Worker**: stays alive between renders to keep the caches. A render that is overtaken is
  stopped by ending the worker, as today. That loses the caches, so it only happens if the
  worker is busy.

## How we know it is right

A script runs each model through both engines and compares:

| What | How |
|---|---|
| `echo` output, warnings, errors | Same text and same line |
| Shape tree | Same CSG, with numbers compared within a tolerance |
| Geometry | Same size, volume, area and number of separate parts, within a tolerance, and a closed surface. Triangles may differ |
| Time | Recorded for each model, to notice when something gets slower |

Models to run it on:

1. OpenSCAD's own tests and examples: 626 models, as of the engine version we use.
2. BOSL2's own tests and examples: 1,057 models. Most check themselves with `assert`, and they
   cover the language very thoroughly.
3. Your real models. These matter most, and we have none yet.
4. Generated models: random but valid programs, to find what nobody thought of. Not built yet;
   they make sense once there is a second engine.

`npm run compare` does this (`test/compare/`). 24 models are skipped because today's engine
crashes on them or takes too long.

Every difference is either fixed or listed in `doc/differences.md` with the reason.

## Steps

Sizes are relative: S, M, L. Each step ends in something that works and is committed by itself.

### 1. Comparison script and test models (S), done

Build the script first and let it compare today's engine with itself. **Done when** all models
run, and the script reliably reports a difference that we put in on purpose.

Result: today's engine agrees with itself on all 1,659 models that it can run. `--self-test`
puts eight kinds of small errors into every result, such as a size that is off by 0.1% or a
volume by 0.2%, and the comparison notices all of them. All models take 80 seconds on the
development machine, and about twice as long the first time.

### 2. Parser (M), done

The whole language, with positions and recovery from errors. **Done when** it accepts and
rejects the same files as today's engine, for all test models and all of BOSL2.

*First benefit for users:* syntax errors with their exact position, without opening a preview.

Result: the parser agrees with today's engine on all 1,738 files of the two collections that
the engine can read, and on 14,468 variants of them with random mistakes, nine in ten of which
both reject. "Agrees" means the same syntax tree, the same warnings about numbers and strings,
and the first error on the same line. Deliberate differences are in
[differences.md](differences.md). `npm run compare:parser` repeats this, with fewer variants.

BOSL2's `std.scad` and the 30 files it includes take about 0.2 seconds to read the first time.
After that, only the file that changed needs to be read again.

### 3. Evaluator (L), done

Everything except geometry: scopes and `$` variables, modules and `children()`, functions as
values, list comprehensions, all built-in functions, `assert`, messages, `$preview`, parameters
and `-D` values. It writes CSG, and today's engine turns that into a mesh.

**Done when** `echo` and CSG match for all test models, BOSL2's tests pass, and the BOSL2
models above take less than half of today's time in the real preview.

*Second benefit:* most of the speed for models that use libraries. This can be switched on for
daily use while the geometry is still to come.

Result, for messages and CSG: all 1,047 BOSL2 models that today's engine can run are the same,
and 606 of 620 of OpenSCAD's. Of the other 14, eight use `dxf_dim` or `dxf_cross`, which are
left to OpenSCAD's engine until step 5, two are not valid UTF-8, and four are syntax errors
that we word or place in our own way. `npm run compare:language` repeats this.
`npm run compare:app` compares everything that the preview gets, including colours, overlays
and exports.

Time per change in the real preview, as shown in its status (ms):

| Model | OpenSCAD's engine | New engine |
|---|---|---|
| BOSL2 rounded box | 620 | 150 |
| BOSL2 gear | 1450 | 190 |

Under Node, in the same worker: only loading BOSL2 500 to 57, rounded box 740 to 130, screw
1200 to 240, gear 1730 to 170. The first preview takes 0.1-0.35 seconds longer. Models that
wait for the geometry gain less: BOSL2's `orientations` example goes from 3.3 to 2.0 seconds.

What the shape tree needs on its way to today's engine: groups that change nothing are left
out, and polyhedra with over 200 points go in as OFF files, as that engine is slow to read
long lists. Both go away with step 4.

Known to be hard:
- How numbers are written in `echo` and `str()`, and exact results such as `sin(30)`.
- Variables take their last value in a scope, but keep the place of their first assignment.
- `$` variables follow the call, others follow the source.
- Very deep recursion, which JavaScript's stack does not allow as such.
- `rands()` with a seed must give the same numbers, or models change their shape.
- `search()` and `lookup()` in their less common forms.
- `text()` size functions (`textmetrics`) need the fonts already in this step.

### 4. Geometry (L), done

Basic shapes, transformations, booleans, `hull`, `minkowski`, `offset`, `projection`,
`linear_extrude` with twist and scale, `rotate_extrude`, `polyhedron`, `render`, and colours
including those of cut surfaces. **Done when** the geometry comparison passes for all test
models that do not use text or imported files, and no model takes longer than today.

Known to be hard:
- The same number and position of points on round shapes, as models rely on them.
- `polyhedron()` with holes or faces the wrong way round. Manifold rejects open meshes, while
  today's engine shows them. We need to show them too, with a warning.
- Shapes that only touch at an edge or a corner.

Result, compared with today's engine:

| Models | The same | Not the same |
|---|---|---|
| OpenSCAD's tests and examples, without text and files | 437 of 462 | 25 |
| BOSL2's | 1,041 of 1,042 | 1 |

None of the 26 is a known mistake of ours. In 18, OpenSCAD's engine fails or is less exact. Six
are the differences in syntax errors and files that are not UTF-8 from step 3, one is the hull of
points in a plane, and one is worded in another way; see [differences.md](differences.md). We also
compared over 4,000 random models, which found four mistakes that no test model shows, two of
them in Manifold.

Time for all those models, added up: OpenSCAD's own from 79 to 11 seconds, BOSL2's from 789 to
99. Only the very first build of a few models takes up to 0.15 seconds longer. In the real
preview (ms per change):

| Model | OpenSCAD's engine | New engine |
|---|---|---|
| Box with holes, `#` and `%` parts | 250 | 73 |
| Plate with 100 holes | 484 | 175 |
| Rounded tray with `minkowski()` | 300 | 187 |
| Flat shapes | 105 | 30 |

How it works, where that is not obvious:

- **Minkowski sums are our own.** Manifold's take seconds for hollow shapes. Ours adds the one
  shape to each flat side of the other, and unites that.
- **Manifold must never get an empty solid.** Uniting one that has been moved makes it ignore
  later cuts (version 4.0.0). The builder leaves them out, and a test covers it.
- **If Manifold crashes**, which one in several thousand random models makes it do, it is
  started again and works out each step by itself. If that fails too, OpenSCAD's engine steps
  in, and the preview says so.
- **Results are kept for the last four runs**, so previews and renders can take turns.

### 5. Text, import and export (M), done

Glyph outlines and `text()` layout with the bundled fonts and `use <font.ttf>`; `import()` of
STL, OFF, OBJ, AMF, 3MF, SVG and DXF; `surface()`; `dxf_dim()` and `dxf_cross()`; export to the seven formats we offer
(3MF is already ours). **Done when** the remaining test models pass, and exported files open in
OpenSCAD with the same size and volume.

*Also fixes* slow import of text STL files, which take about ten times as long as binary ones.

`import()` of JSON was in this step at first. It is one of the experimental features that are off
today, so it stays out.

Result, for all test models and compared with today's engine:

| Models | The same | Not the same |
|---|---|---|
| OpenSCAD's tests and examples | 578 of 616 | 38 |
| BOSL2's | 1,042 of 1,043 | 1 |

None of the 39 is a known mistake of ours. In 21, OpenSCAD's engine fails or is less exact. Ten are
messages about files that we word or place in our own way, two are flat parts that touch in a
point, and six are the syntax errors and files that are not UTF-8 from step 3. See
[differences.md](differences.md). The time for all these models, added up, goes from 895 to 93
seconds.

We also compared random files and texts, which are harder on the readers than the test models:

| What | The same |
|---|---|
| Random DXF files | 661 of 665 |
| Random SVG files | 5,384 of 5,500 |
| Random texts with random options | 17,744 of 17,771 |
| All characters of the bundled fonts and five others | All |

Those we looked at differ by rounding, by points on straight lines that do not change the shape, or
in rare combinations of accents.

Exports are checked by letting OpenSCAD read our files back (`own-exports.mjs`): all models have
the same size and volume in all seven formats, except one SVG that OpenSCAD rounds when it
reads it.

In the real preview (ms per change):

| Model | OpenSCAD's engine | New engine |
|---|---|---|
| Two lines of extruded text | 145 | 75 |
| DXF, SVG and `surface()` together | 135 | 50 |
| Text STL with 160,000 triangles, with a cube cut out | 22,000 | 1,270 |

How it works, where that is not obvious:

- **The language asks for files, the worker brings them.** A model is run again if it turns out
  to need a file that was not sent along.
- **Files are unpacked before building.** The browser only unpacks zip and PNG files in the
  background, and building cannot wait.
- **Fonts are our own reader.** It covers TrueType and OpenType fonts, ligatures, kerning,
  accents, and Arabic and Hebrew. It ignores hints for small screens, which some fonts have.

### 6. Switch over (S), done

1. A setting `scad.engine` chose between the two, from step 3 on.
2. The list of parameters is our own too (`src/lang/parameters.ts`). It was the last thing
   that only OpenSCAD's engine could do. It is the same as OpenSCAD's for all 681 different files
   of the two collections, apart from BOSL2's tests, and for 4,998 of 5,000 random ones. Choices
   that differ are in [differences.md](differences.md).
3. The new engine became the default in version 0.1.0. The comparisons allow it: every
   difference they show is explained.
4. Version 0.2.0 removed OpenSCAD's engine, its download, its notices and the setting. If a
   model fails now, the log says why. The comparison scripts download that engine themselves,
   and keep the code to run it in `test/compare/`.

## Since then: export to STEP, GLB and PLY

OpenSCAD cannot read these three, so `own-exports.mjs` does not check them. Version 0.4.0 was
checked with other programs' readers, on the models of OpenSCAD's tests and examples:

| Format | Checked with | The same size and area |
|---|---|---|
| GLB | The Khronos validator and trimesh | All 324, without errors or warnings |
| PLY | trimesh | All 324 |
| STEP | OpenCASCADE, the kernel of FreeCAD | 318 of 324, as valid solids |

Of the six, two are broken STL files that the models import, two are a polyhedron whose two triangles
lie back to back, and one is scaled to zero so that its walls meet in a line. The sixth has an
inside-out polyhedron, which our file turns the right way round.

How the STEP files are made (`src/export/step.ts`), where that is not obvious:

- **Triangles in the same plane become one face**, with its holes, if they have the same colour.
  Points in the middle of a straight edge are left out.
- **Every triangle can be a face instead**, with the setting `scad.export.step` (version 0.5.0). Of
  306 test models, 302 are right that way. Two of the others are the back-to-back polyhedron, one is
  the one that gets turned, and one has points a millionth of a millimetre apart.
- **Reading STEP files is left out.** It needs a CAD kernel, which would be many times larger than
  the whole extension.

## Since then: progress

The status bar and the line below the buttons show a percentage while something runs
(`src/webview/progress.ts`, version 0.5.0). It compares the time so far with the last run of the same
kind: preview, render, or export to that format. What we tried first does not work:

- **Counting the steps of a model** is no measure of time. Manifold puts unions off until the end:
  for 400 spheres, 6 of 7 seconds come after the last step.
- **Manifold's own counter** cannot be read while it works, as it runs in one thread.
- **Working out unions in small groups** gives steadier steps, but makes some models 3 to 6 times
  slower.

## Decision: who does the geometry

Decided on 2026-12-31: A, Manifold.

Booleans on meshes are the hardest part to get right: rounding errors cause holes and crashes
in rare cases that are hard to find.

| | A. Manifold (chosen) | B. Our own, in TypeScript |
|---|---|---|
| What it is | The library OpenSCAD itself uses for this, a separate project | Written from scratch |
| Meets "no OpenSCAD code" | Yes | Yes |
| Meets "all JavaScript/TypeScript" | No, C++ compiled to WebAssembly (0.7 MB) | Yes |
| Results | Same method as today, so the comparison is strict | Will differ in rare cases |
| Speed | Measured above | Unknown, probably slower |
| Work | Step 4 as described | Step 4 becomes by far the largest step |
| Licence | Apache 2.0 | Ours |

**Why A.** The original wish was "from scratch, in JavaScript/TypeScript", and A
departs from that for this one part. The interface in the design keeps B possible later, with A
as its referee. The same question comes up, smaller, for reading font files: there is an
MIT-licensed library (opentype.js), or we write our own reader.

## Risks

| Risk | What we do about it |
|---|---|
| Rare differences that no test shows, giving a wrong part | Real models in the comparison; both engines available until the end; a setting to go back |
| The evaluator turns out much slower than the experiment | Measure BOSL2 early in step 3, before all built-in functions exist |
| "Exactly like OpenSCAD" has no end | Differences may be accepted, but are written down |
| OpenSCAD moves on | We follow our pinned version; newer features are decided one by one |
| Phase 1 needs fixes meanwhile | Steps are small and separate, and the old engine is not touched |

## Not part of this

Go to Definition, suggestions and parameter hints came in version 0.3.0 (`src/hints/`,
`src/languageFeatures.ts`). They work on tokens rather than on the syntax tree, as they are needed
most while the code is not finished. For code that is, both agree on all names in the two
collections, apart from a few in `for (;;)` loops that define variables in their last part.

Not planned yet: an outline of the file, and renaming.

## Next

Nothing is planned. Two things are open:

- **Real models.** All comparisons use models of OpenSCAD and BOSL2, and random ones. To compare
  your own: `npm run compare -- --models DIR --library DIR`.
- **Licence.** Since 0.9.0 the extension is under the GPL, version 3 or later: version 2 alone does not go
  with the Apache licence of Manifold.
