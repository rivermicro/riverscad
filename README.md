# RiverSCAD

**Live preview, parameters and export for [OpenSCAD](https://openscad.org) models, inside VS Code.**
You need nothing else: no OpenSCAD, no other programs, no account, no internet connection.

![Code on the left, and the model it makes on the right](media/preview.png)

- **Live preview.** The model follows your code as you type, with colours, `#` and `%`, and 2D shapes.
- **Parameters.** Sliders and lists for the values in your model, from the same comments as OpenSCAD's
  Customizer.
- **Export** to STL, 3MF, STEP, GLB, PLY, OFF, OBJ, AMF, SVG and DXF. STEP files can have true round
  faces, so that CAD programs see a cylinder rather than many flat strips.
- **Help while you type.** Suggestions, parameter hints, Go to Definition, and mistakes underlined.
- **Libraries** such as BOSL2 work, as do `import()`, `surface()` and `text()`.
- **Private.** Everything runs on your computer. Nothing is sent anywhere, and there is no telemetry.

## Start

Open a `.scad` file and press `Ctrl+K V` (`Cmd+K V` on a Mac), or use the preview button at
the top right of the editor.

RiverSCAD needs VS Code 1.90 or later. It has commands and keys of its own, so other OpenSCAD
extensions can stay installed. If you then get suggestions twice, turn off `scad.hints.enabled`.

## The preview

Drag to rotate, right-drag to pan, and turn the wheel to zoom in on the place under the pointer. The
view keeps the whole model in sight until you move it; **Fit** goes back to that. Click an end of the
axis marker in the corner to look from that side.

How long the last update took and the size of the model are in VS Code's status bar.

Click in the preview to use its keys:

| Key | Does |
|---|---|
| `R` | Render |
| `E` | Export… |
| `P` | Show or hide the parameters |
| `F` | Fit the model in the view |
| `A` | Show or hide the axes and their coordinates |
| `G` | Show or hide the grid |
| `W` | Show or hide the edges of the model |
| `1` `2` `3` `4` `5` `6` | Look from the front, right, top, back, left, bottom |
| `Esc` | Cancel the render |

**Edges** draws a line wherever two faces meet at an angle, which shows how coarse round shapes are.
These are also the edges of a STEP file with `faceted` faces.

Messages are listed below the view. Click one to go to its line in the code.

## Libraries and other files

`include` and `use` work for files inside the workspace folder, and the preview follows
changes to them. For shared libraries, list the folders that contain them in your settings.
For example, if BOSL2 is in `~/openscad/BOSL2`:

```json
"scad.libraryFolders": ["~/openscad"]
```

`import()` and `surface()` work for files in the same places.

`text()` uses the bundled Liberation fonts. Fonts installed on your system are not used; to
use another font, put the file in the workspace and add `use <font.ttf>`.

## Render and export

**Render** shows the model as it will be exported: with `$preview` set to false and
without the `#`/`%` overlays. The next update returns to the preview. It always uses the code as it is
in the editor, saved or not.

While something takes a moment, the status bar says what, and a line below the buttons shows how
far it is. The percentage is an estimate: it compares the time so far with the last run of the same
kind. The first time, and when a run takes longer than the last one, you see the seconds instead.

**Export…** always renders the model this way first. The status bar shows how far it is, too. The file name's ending decides the format:

| For | Format | Keeps colours |
|---|---|---|
| 3D printing | **3MF**, which also says that sizes are in millimetres | Yes |
| 3D printing, with programs that do not read 3MF | STL | No |
| CAD programs | STEP (`.step` or `.stp`) | Yes, but not transparency |
| Viewers, the web and presentations | GLB | Yes |
| Mesh tools | PLY, OFF | Yes |
| Mesh tools | OBJ, AMF | No |
| 2D models, such as for laser cutters | SVG, DXF | No |

The setting `scad.export.step` says what the faces in STEP files are:

- `faceted`, unless you change it: each flat side is one face that CAD programs can work with. A
  cylinder is as many flat strips as `$fn` gives it. Detailed spheres make large files that CAD
  programs open slowly.
- `round`: cylinders, cones, spheres and tori become true round faces, also where something is cut
  away from them, and for rounded corners from `offset`, `hull` or `minkowski`. The files are much
  smaller. What is not clearly round stays flat:
  - Shapes with up to 12 sides, which could be meant as polygons. Small holes have few sides
    unless you raise `$fn`.
  - Shapes that are scaled to an oval, twisted, or not round to begin with.
  - Pieces with only a few strips left, and places where the true surfaces would not meet properly.
- `triangles`: every triangle is a face, if a program has trouble with the other kinds.

Round faces are where you meant the shape to be, so the size differs a little from the mesh: a
cylinder from OpenSCAD is slightly thinner than its radius says.

## Parameters

![The Parameters panel next to a model that shows its edges](media/parameters.png)

**Parameters** opens a panel for trying other values without editing the code. It lists the
top-level values of the model, and reads the same comments as OpenSCAD's Customizer:

```scad
// Width of the box
width = 20;       // [10:100]
/* [Style] */
shape = "round";  // [round, square]
/* [Hidden] */
wall = 2;
```

Render and Export use the values from the panel too. Your model's code is never changed.

**Save as…** keeps the values under a name, in a `.json` file next to the model (`box.json` for
`box.scad`). This is the file OpenSCAD's Customizer uses, so the sets work in both programs.
Values that are not saved last until you close the preview.

## Colours

The 3D view follows the editor's theme. For a fixed look, such as Paper, Blueprint or Midnight, pick
a colour scheme in the setting `scad.preview.colorScheme`.

## Writing code

Mistakes in the syntax are underlined as you type, and listed in the Problems panel. No preview
is needed for that. While one is open, you also see the other errors and warnings there, for
included files too. An error raised inside a library is shown on the
line of yours that led to it, with links to the library's code.

While you type, suggestions list the names that fit: modules, functions, variables and
parameters, from your files, your libraries and the language itself. Inside parentheses, a hint
shows the parameters. What is said about a name comes from the comment above its definition.
Press `F12`, or `Ctrl`-click (`Cmd`-click on a Mac), to go to where a name is defined, or on an
`include` or `use` to open that file.

## Settings

Use the gear in the preview, or run **RiverSCAD: Open Settings**.

| Setting | For |
|---|---|
| `scad.hints.enabled` | Suggestions and parameter hints while typing. On unless you turn it off |
| `scad.preview.colorScheme` | Colours of the 3D view |
| `scad.export.step` | Faces in STEP files: `faceted` for one per flat side, `round` for true round faces, or `triangles` for one per triangle |
| `scad.preview.show` | Whether previews start with the axes, the grid, and the edges of the model. The buttons and keys change it for one preview |
| `scad.preview.update` | When the preview follows the code: `onType`, or `onSave` for models that take long |
| `scad.preview.debounceMs` | How long to wait after a change before the preview follows |
| `scad.export.format` | The format that **Export…** suggests for 3D models. `stl` unless you change it |
| `scad.libraryFolders` | Where shared libraries are |

## Compared with OpenSCAD

RiverSCAD has an engine of its own, on top of the Manifold geometry library that OpenSCAD uses too.
It is made to show the same as OpenSCAD 2026.01.02, and is checked against it on more than 1,600
models. In a few places it differs on purpose. For example, `hull()` and `minkowski()` are exact, and
damaged or unusual files in `import()` give a clear message or are read where OpenSCAD fails.

Known limits:

- `text()` has the Liberation fonts only, unless you add font files.
- STEP files can be written, but not read.
- STEP files with `round` faces are in rare cases not valid. If a CAD program does not take one, use
  `faceted`.

Something else that is not right? Please
[report it](https://github.com/rivermicro/riverscad/issues), if possible with the model.

## Licence

RiverSCAD is free to use, also at work. It is not open source: the [licence](LICENSE) says what you may
do with it. Whatever you make with it is yours. It includes Manifold, three.js and the Liberation fonts,
which have licences of their own, in the `third_party` folder of the extension.

RiverSCAD is an independent project. It is not made, endorsed or supported by the OpenSCAD project.
"OpenSCAD" is used only to say which files it is for.
