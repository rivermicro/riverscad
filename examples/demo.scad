// Open the preview: Ctrl+K V (Cmd+K V), or "OpenSCAD: Open Preview to the Side".
// Its Parameters button lets you try other values for these.

// Edge length of the cube
size = 20; // [5:50]
// How round the hollow is, from barely to fully
hollow = 1.3; // [1.05:0.05:1.4]

/* [Peg] */
peg = true;
peg_color = "red"; // [red, orange, steelblue:blue]

/* [Hidden] */
$fn = $preview ? 48 : 96;

difference() {
  cube(size, center = true);
  sphere(size / 2 * hollow);
}
if (peg) translate([size * 1.2, 0, 0]) color(peg_color) cylinder(h = size, r = size / 4);
