// What the language brings along, written as if it were a file of definitions. The
// parameters are in the order in which values without a name are given to them.

import { SourceFile } from '../lang/source.ts';
import { readOutline } from './outline.ts';

const SOURCE = `
// A box. The size is one number for a cube, or [x, y, z].
module cube(size = 1, center = false);
// A ball with radius r or diameter d.
module sphere(r = 1, d);
// A cylinder, or a cone if the radius at the bottom (r1, d1) is another than at the top (r2, d2).
module cylinder(h = 1, r1 = 1, r2 = 1, center = false, r, d, d1, d2);
// A solid from a list of points and a list of faces. Each face lists the indexes of its points, clockwise as seen from outside.
module polyhedron(points, faces, convexity = 1);
// A flat rectangle. The size is one number for a square, or [x, y].
module square(size = 1, center = false);
// A flat circle with radius r or diameter d. With a low $fn it is a regular polygon.
module circle(r = 1, d);
// A flat shape from a list of points. Paths can list the indexes of the points, also for holes.
module polygon(points, paths, convexity = 1);
// Flat text. halign is "left", "center" or "right", and valign "baseline", "top", "center" or "bottom".
module text(text = "", size = 10, font, halign = "left", valign = "baseline", spacing = 1, direction = "ltr", language = "en", script = "latin");
// The shape in a file: STL, OFF, OBJ, AMF, 3MF, SVG or DXF.
module import(file, layer, convexity = 1, origin = [0, 0], scale = 1, center = false, dpi = 96, id);
// A landscape from a file with a grid of heights, or from a PNG image.
module surface(file, center = false, convexity = 1, invert = false);

// Moves the shape by [x, y, z].
module translate(v);
// Turns the shape by degrees around [x, y, z], or by one angle around the axis v.
module rotate(a, v);
// Stretches the shape by a factor, or by [x, y, z].
module scale(v);
// Stretches the shape to [x, y, z]. 0 leaves a side as it is, unless auto is true.
module resize(newsize, auto = false, convexity);
// Mirrors the shape at the plane through the origin that stands at right angles to v.
module mirror(v);
// Transforms the shape by a matrix with four columns, and three or four rows.
module multmatrix(m);
// Gives the shape a color: a name, "#rrggbb", or [red, green, blue, alpha] from 0 to 1.
module color(c, alpha = 1);
// Makes a flat shape larger or smaller: with round corners by r, or with sharp ones by delta.
module offset(r = 1, delta, chamfer = false);
// The shadow of a solid on the floor, or with cut = true, its section at height 0.
module projection(cut = false, convexity);
// Gives a flat shape a height. On its way up, it can turn by twist degrees and change its scale.
module linear_extrude(height = 100, v = [0, 0, 1], scale = 1, center = false, twist = 0, slices, segments, convexity);
// Turns a flat shape around the Z axis. It must be all on one side of it.
module rotate_extrude(angle = 360, start, convexity);

// Joins shapes into one.
module union();
// Cuts all other shapes out of the first one.
module difference();
// Keeps what all shapes have in common.
module intersection();
// The smallest shape without hollows that contains all shapes.
module hull();
// Fills the holes of a flat shape.
module fill();
// Adds one shape to every point of another, for example to round its edges with a ball.
module minkowski(convexity);
// Works out the shape completely, in the preview too.
module render(convexity = 1);
// Treats shapes as one.
module group();
// What the call of this module was given to work on: all of it, or those with an index.
module children(index);
// Repeats what follows for every value.
module for(i = [0 : 10]);
// Repeats what follows for every value, and keeps what all results have in common.
module intersection_for(i = [0 : 10]);
// Sets values for what follows.
module let(x = 0);
// Writes values to the messages.
module echo(value);
// Stops with an error if the condition is not true.
module assert(condition, message);

// Stops with an error if the condition is not true. A value can follow.
function assert(condition, message) = 0;
// Writes values to the messages. A value can follow.
function echo(value) = 0;
// The number without its sign.
function abs(x) = 0;
// 1, 0 or -1 for numbers above, equal to and below 0.
function sign(x) = 0;
// The sine of an angle in degrees.
function sin(degrees) = 0;
// The cosine of an angle in degrees.
function cos(degrees) = 0;
// The tangent of an angle in degrees.
function tan(degrees) = 0;
// The angle in degrees that has this sine.
function asin(x) = 0;
// The angle in degrees that has this cosine.
function acos(x) = 0;
// The angle in degrees that has this tangent.
function atan(x) = 0;
// The angle in degrees from the X axis to the point [x, y].
function atan2(y, x) = 0;
// The next whole number below.
function floor(x) = 0;
// The next whole number above.
function ceil(x) = 0;
// The nearest whole number.
function round(x) = 0;
// The square root.
function sqrt(x) = 0;
// e to the power of x.
function exp(x) = 0;
// The natural logarithm.
function ln(x) = 0;
// The logarithm to base 10, or with two values, that of the second to the base of the first.
function log(x) = 0;
// The base to the power of the exponent.
function pow(base, exponent) = 0;
// The smallest of several numbers, or of a list of them.
function min(values) = 0;
// The largest of several numbers, or of a list of them.
function max(values) = 0;
// The length of a vector.
function norm(v) = 0;
// The cross product of two vectors.
function cross(a, b) = 0;
// How many items a list has, or characters a string.
function len(value) = 0;
// One list with the items of all lists.
function concat(lists) = 0;
// One string from all values.
function str(values) = 0;
// The characters with these Unicode numbers.
function chr(numbers) = 0;
// The Unicode number of the first character.
function ord(text) = 0;
// Finds the value for a key in a table of [key, value], and works out those in between.
function lookup(key, table) = 0;
// The indexes at which values are found in a list, or the characters of a string in another.
function search(match, list, matches_per_value = 1, column = 0) = 0;
// A list of random numbers. The same seed gives the same ones.
function rands(min, max, count, seed) = 0;
// Whether there is no value.
function is_undef(value) = 0;
// Whether the value is true or false.
function is_bool(value) = 0;
// Whether the value is a number.
function is_num(value) = 0;
// Whether the value is a string.
function is_string(value) = 0;
// Whether the value is a list.
function is_list(value) = 0;
// Whether the value is a function.
function is_function(value) = 0;
// The version as [year, month, day].
function version() = 0;
// The version as one number, such as 20260102.
function version_num() = 0;
// A length from a dimension in a DXF file.
function dxf_dim(file, layer, origin = [0, 0], scale = 1, name) = 0;
// The point where two lines in a layer of a DXF file cross.
function dxf_cross(file, layer, origin = [0, 0], scale = 1) = 0;
// The name of the module that called this one, or of one further out.
function parent_module(index = 1) = 0;

// The ratio of a circle's circumference to its diameter.
PI = 3.14159;
// How many sides round shapes have. 0 leaves it to $fa and $fs.
$fn = 0;
// The smallest angle of a side of round shapes, in degrees.
$fa = 12;
// The smallest length of a side of round shapes.
$fs = 2;
// True in the preview, and false when rendering or exporting.
$preview = true;
// The time in an animation, from 0 to 1.
$t = 0;
// How many shapes the call of this module was given.
$children = 0;
// The direction of the view.
$vpr = [55, 0, 25];
// The place that the view is centered on.
$vpt = [0, 0, 0];
// How far the camera is from there.
$vpd = 140;
// The angle that the camera can see, in degrees.
$vpf = 22.5;
`;

export const builtins = readOutline(new SourceFile('', SOURCE)).root.definitions;
