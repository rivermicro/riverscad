# RiverSCAD

**See your [OpenSCAD](https://openscad.org) models in 3D while you write them, right inside VS Code.**
Nothing else to install: no OpenSCAD, no account, no internet connection.

![Code on the left, and the model it makes on the right](media/preview.png)

- **Live preview** that follows your code as you type
- **Sliders and lists** to try out sizes without touching the code
- **Export** for 3D printers, CAD programs, laser cutters and the web
- **Help while you type:** suggestions, parameter hints, and mistakes underlined
- **Libraries** such as BOSL2 work
- **Private:** your models stay on your computer, and there is no telemetry

## Your first model in five minutes

You need VS Code 1.90 or later, with RiverSCAD installed from the Extensions view.

### 1. Open the preview

Make a new file called `holder.scad`, and paste this pen holder:

```scad
// Outer width
width = 60;   // [40:100]
height = 90;  // [50:120]
// Thickness of the wall and the floor
wall = 3;     // [2:6]
// How smooth round shapes are
$fn = 64;     // [16:128]

difference() {
  cylinder(d = width, h = height);
  translate([0, 0, wall])
    cylinder(d = width - 2 * wall, h = height);
}
```

Press `Ctrl+K`, then `V` (`Cmd+K`, then `V` on a Mac), or click the preview button at the top right of the
editor. The model appears next to your code.

### 2. Look around

Drag to rotate, right-drag to move, and turn the wheel to zoom. Lost? Click in the preview and press `F`
to fit the model in the view.

### 3. Change something

Set `height` to `60` and back to `90`, and watch the model follow. Now put a `#` in front of `translate`:
the part that is cut away shows up in red. Remove the `#` again when you have seen enough.

### 4. Play with the sliders

Click in the preview and press `P`. The values at the top of your file are now sliders, because of the
comments behind them, such as `// [40:100]`. Your code stays as it is.

![The pen holder with its sliders](media/parameters.png)

### 5. Export it

Press `E`, and choose a name and a format. For a 3D printer, pick **3MF** and open the file in your slicer.

That's it. The rest of this page is for looking things up.

## Buttons and keys

The buttons are above the preview. The keys work after a click in the preview.

| Key | Does |
|---|---|
| `R` | Render: show the model exactly as it will be exported |
| `E` | Export |
| `P` | Parameters |
| `F` | Fit the model in the view |
| `A` `G` `W` | Show or hide the axes, the grid, the edges |
| `1` to `6` | Look from the front, right, top, back, left, bottom |
| `Esc` | Cancel a render |

Times, sizes and progress are in the status bar at the bottom of the window.

## Parameters

Values at the top of your file become controls, with the same comments as in OpenSCAD's Customizer:

```scad
/* [Size] */
// Width of the box
width = 20;       // [10:100]
/* [Look] */
shape = "round";  // [round, square]
lid = true;
/* [Hidden] */
gap = 0.2;
```

| Write | To get |
|---|---|
| `// [10:100]` behind a value | A slider |
| `// [0:0.5:5]` | A slider with steps of 0.5 |
| `// [round, square]` | A list |
| `// [10:Small, 20:Large]` | A list with names |
| `true` or `false` as the value | A checkbox |
| A comment on the line above | An explanation |
| `/* [Size] */` | A group with a name. What follows `/* [Hidden] */` is not shown |

**Save as…** keeps your values under a name, in a `.json` file next to the model. OpenSCAD can use it too.

## Which format?

| For | Use | Colours |
|---|---|---|
| 3D printing | **3MF**, or STL for older programs | 3MF only |
| CAD programs | **STEP** | Yes |
| The web and presentations | **GLB** | Yes |
| Laser cutting, and other flat shapes | **SVG** or DXF | No |
| Mesh tools | PLY, OFF, OBJ, AMF | PLY and OFF |

**Round shapes in STEP.** OpenSCAD makes cylinders from many flat strips, and STEP files show them that
way: each strip is a face. A higher `$fn` makes them rounder, and the files larger. True round faces are
planned for [RiverSCAD Pro](#riverscad-pro). If a program has trouble with a file, set `scad.export.step`
to `triangles`.

## Libraries, files and fonts

- **Files in your project** work with `include`, `use`, `import()` and `surface()`.
- **Shared libraries:** list the folder that contains them in your settings. If BOSL2 is in
  `~/openscad/BOSL2`, that is:

  ```json
  "scad.libraryFolders": ["~/openscad"]
  ```

- **Fonts:** `text()` uses the Liberation fonts that come with RiverSCAD, and not those of your
  computer. For another one, put its file in your project and add `use <font.ttf>`.

## Writing code

Mistakes are underlined and listed in the Problems panel. While you type, you get suggestions from your
own files, your libraries and the language. Press `F12` on a name to see where it is defined.

## Settings

Click the gear above the preview, or run **RiverSCAD: Open Settings**.

| Setting | What it does |
|---|---|
| `scad.preview.update` | Follow the code as you type, or only when you save |
| `scad.preview.debounceMs` | How long to wait after you type |
| `scad.preview.show` | Start with axes, grid and edges, or without |
| `scad.preview.colorScheme` | Colours of the preview |
| `scad.export.format` | The format to suggest first |
| `scad.export.step` | Faces in STEP files: `faceted` or `triangles` |
| `scad.libraryFolders` | Where your shared libraries are |
| `scad.hints.enabled` | Suggestions and hints while you type |

## Questions

**The preview is slow.** Lower `$fn` while you work on the model, or set `scad.preview.update` to `onSave`.

**I see suggestions twice.** Another OpenSCAD extension makes them too. Turn off `scad.hints.enabled`, or
the other extension.

**Is it the same as OpenSCAD?** Nearly. RiverSCAD has its own engine, which is compared with OpenSCAD on
more than 1,600 models. In a few places it differs on purpose: for example, `hull()` and `minkowski()` are
exact.

**Can it open STEP files?** No, it can only write them.

**Something is wrong, or missing.** Please
[tell us](https://github.com/rivermicro/riverscad/issues), if possible with the model.

## RiverSCAD Pro

RiverSCAD is free, and stays free. For people who work with CAD programs, we plan a separate paid version
with more. The first thing in it: STEP files with **true round faces**, so that a cylinder is one smooth
face and not many flat strips. [What else should Pro do for you?](https://github.com/rivermicro/riverscad/issues)

## Licence

Copyright © 2026–2027 River Microelectronics.

RiverSCAD is free software under the [GNU General Public License](LICENSE), version 3 or later. You may use
it for anything, also at work, and share and change it under the same licence. It comes without any
warranty. The source code is [on GitHub](https://github.com/rivermicro/riverscad).

What you make with RiverSCAD is yours. The licences of Manifold, three.js and the Liberation fonts, which it
includes, are in the `third_party` folder.

RiverSCAD is an independent project, not made, endorsed or supported by the OpenSCAD project.
