// A knob for a potentiometer. Open the Parameters panel
// in the preview to adjust it.

// Outer diameter
diameter = 36; // [20:60]
height = 16; // [10:30]
grips = 10; // [6:24]
// Diameter of the shaft
shaft = 6; // [3:0.5:10]

/* [Colours] */
body = "#f2b632";
pointer = "white"; // [white, orange, red]

/* [Hidden] */
$fn = 48;
radius = diameter / 2;

// One of the hollows around the edge.
module grip(angle)
  rotate(angle) translate([radius + 2, 0, -1])
    cylinder(d = 7, h = height + 2);

color(body) difference() {
  union() {
    cylinder(r = radius, h = height - 3);
    translate([0, 0, height - 3])
      cylinder(r1 = radius, r2 = radius - 3, h = 3);
  }
  for (i = [1:grips]) grip((i + 0.5) * 360 / grips);
  translate([0, 0, -1]) cylinder(d = shaft, h = height - 4);
}
color(pointer) translate([radius * 0.35, -1, height])
  cube([radius * 0.4, 2, 1]);
