//// root-lines
cube(1);
!cube(2);
#!cube(3);
!cube(4);
//// if-groups
if (false) cube(1);
if (true) {}
if (false) {} else {}
if (false) {} else cube(1);
if (true) echo(1);
if (true) { a = 1; }
if (false) cube(1); else echo(1);
//// for-groups
for (i = []) cube(1); for (i = [1]) echo(i); let (a = 1) echo(1); let (a = 1) {} module m() {} m(); for () cube(1); intersection_for (i = []) cube(1); intersection_for () cube(1); union() {} assert(true) {} children(); union() children();
//// trace-tail
function f(x) = g(x);
function g(x) =
 h(x);
function h(x) =
   assert(x == 1) x;
echo(
   f(2));
//// trace-tail-self
function f(n) = n == 0
   ? assert(false)
   : f(n - 1);
echo(f(5));
//// trace-tail-mutual
function f(n) = n == 0
   ? assert(false)
   : g(n - 1);
function g(n) = n == 0
   ? assert(false)
   : f(n - 1);
echo(f(5));
//// trace-tail-let
function f(n) = n == 0
   ? assert(false)
   : let (m = n - 1)
     f(m);
echo(f(2));
//// trace-module-assign
module m(x) { a = assert(false); }
module k() { m(3); }
k();
//// trace-module-in-assign
module m(x) { a = x; b = f(a); cube(b); }
function f(x) = assert(x > 5) x;
module k() { union() m(3); }
k();
//// seeds
echo(rands(0, 1, 2, 1.5), rands(0, 1, 2, 1.25), rands(0, 1, 2, 2.5), rands(0, 1, 2, 0.5), rands(0,1,2,4294967296), rands(0,1,2,4294967295), rands(0,1,2,2147483648), rands(0,1,2,1e10), rands(0,1,2,0), rands(0,1,2,-1), rands(0,1,2,-1.5), rands(0,1,2,1/0), rands(0,1,2,0/0), rands(0,1,2,4294967297), rands(0,1,2,-2147483649));
echo(rands(0, 1, 2, 1), rands(0, 1, 2, 2), rands(0, 1, 2, 3));
//// infinite-ranges
echo([1/0:2], [for (i = [1/0:2]) i], len([for (i = [2:1/0]) i]), [for (i = [-1/0:2]) i], [for (i = [2:-1/0]) i], [for (i = [0/0:2]) i], [for (i=[1:0/0]) i], [for (i = [1:1/0:3]) i], [for (i=[1:-1/0:3]) i], [for (i = [1/0:1/0]) i], [for (i=[1:0/0:3]) i], [for (i=[1/0:-1:0]) i]);
//// compare-nested
echo([[1, "a"], 2] < [[1, 2], 3], [undef] < [undef], [true] > [1], [function() 1] >= [function() 1], [1, [1:2]] < [1, [1:3]]);
//// each-odd
echo([each [undef, 1], each undef, each function() 1, each "", for () 5, for (i = []) 1]);
//// if1
if (false) cube(1);
//// if2
if (true) {}
//// if3
if (false) {} else {}
//// if4
if (false) {} 
//// if5
if (true) {} else cube(1);
//// if6
if (true) { a = 1; }
//// if7
if (true) { module m() {} }
//// if8
if (true) ;
//// if9
if (true) { *cube(1); }
//// echo1
echo("a") cube(1);
//// echo2
echo("a") { union() {} }
//// echo3
echo("a") { echo("b"); echo("c"); }
//// echo4
assert(true) if (false) cube(1);
//// echo5
assert(true) { a = 1; }
//// echo6
echo("a") children();
//// order-nested
echo([1] <= ["a"], [1] >= ["a"], [1] > ["a"], [1] < ["a"]);
//// for-empty
for (i = [1]) {}
for (i = [1]);
//// range-where
a = [5:1]; echo(a); function f(n) = [n:1]; echo(f(3)); echo(f(4)[0]); for (i = [5:1]) echo(i); b = [5:0-1]; c = [3+1:1]; d = [5:1:1]; e = [0+1:-1:5]; n = 5; g = [n:1]; h = [5:n-5];
//// scale-odd
scale([1/0, 1, 2]) cube(1); scale([1, 0/0, 2]) cube(1); mirror([1/0, 0, 0]) cube(1);
//// translate-odd
translate([1/0, 0, 0]) cube(1); translate([1, 2, "a"]) cube(1);
//// unknown-args
module m(a) { echo(a, b); n(); function f() = b; echo(f()); } module n() echo(b); m(b = 1); m(1, b = 2); function f(a) = [a, c]; echo(f(1, c = 3)); g = function(a) [a, c]; echo(g(1, c = 4)); m(b = 1, b = 3); b = 100; m(b = 5); m(); function k(a = c, c = 1) = a; echo(k()); module q(a = z) echo(a); q(z = 5);
//// children-args
module m() children([0:9999]); m() cube(1); module p() { children(0) cube(1); children() {} } p() cube(2); module r() children([0:-1:5]); r() cube(1);
//// t1
translate([0, undef]) cube(1);
//// t2
translate([undef, 0]) cube(1);
//// t3
translate([0, "a"]) cube(1);
//// t4
translate([0, 1, undef]) cube(1); translate([0]) cube(1); translate([1,2,3,4]) cube(1); translate([0, 1/0]) cube(1); translate([[1], 2]) cube(1); scale([2, undef]) cube(1); mirror([1, undef]) cube(1); rotate(30, [1, undef]) cube(1); scale([undef, 2]) cube(1); scale([2,3,undef]) cube(1);
//// leaf-children
cube(1) sphere(2); cube(1) { echo("x"); } text("a") cube(1); cube(1) {} import("a.stl") cube(2);
//// re1
rotate_extrude() translate([5, 0]) circle(1);
//// re2
rotate_extrude(angle = undef) translate([5, 0]) circle(1);
//// re3
rotate_extrude($fn = 5) translate([5, 0]) circle(1);
//// re4
rotate_extrude($fn = 6) translate([5, 0]) circle(1);
//// re5
rotate_extrude(angle = 360, $fn = 5) circle(1); rotate_extrude(start = 10) circle(1); rotate_extrude(angle = 1/0, $fn = 5) circle(1);  rotate_extrude(angle = "a", $fn = 5) circle(1); rotate_extrude(a = 1/0, $fn = 5) circle(1); rotate_extrude(angle = "a", a = 30) circle(1);
//// re6
rotate_extrude($fn = 5) circle(1); rotate_extrude($fn = 7) circle(1);
//// le
linear_extrude(5, slices = 1/0) circle(1); linear_extrude(5, segments = 1/0) circle(1); linear_extrude(5, segments = "a") circle(1); linear_extrude(5, twist = 1/0) circle(1); linear_extrude(5, scale = [1/0, 1]) circle(1); linear_extrude(5, scale = [1, "a"]) circle(1);linear_extrude(5, slices = -4) circle(1);
//// log
echo(log(), log(1, 2, 3), log("a"), log(10, "a"), atan2(1), pow(), rands(), rands(1,2,3,4,5));
//// dup-unknown-builtin
cube(1, foo = 1, foo = 2); cube(1, $x = 1, $x = 2); echo(sin(1, $x = 1)); translate([1, 0, 0], foo = 3) cube(foo);
//// a1
for (i = [1/0:2]) echo(i);
//// a2
for (i = [-1/0:2]) echo(i);
//// a3
for (i = [2:1/0]) echo(i);
//// a4
for (i = [2:-1/0]) echo(i);
//// a5
for (i = [0/0:2]) echo(i);
//// a6
for (i = [1:0/0]) echo(i);
//// a7
for (i = [1:0/0:3]) echo(i);
//// a8
for (i = [1/0:-1:0]) echo(i);
//// a9
for (i = [2:-1:-1/0]) echo(i);
//// a10
for (i = [3:0:1]) echo(i);
//// a11
for (i = [1:0:1]) echo(i);
//// a12
for (i = [1:-1/0:3]) echo(i);
//// a13
for (i = [3:-1/0:1]) echo(i);
//// a14
for (i = [-1/0:-1:2]) echo(i);
//// a15
for (i = [-1/0:-1/0]) echo(i);
//// a16
for (i = [-1/0:0:2]) echo(i);
//// range-equal
echo([0:2:3] == [0:2:2], [1:1:1] == [1:5:1], [0:1:2] < [0:2:2], [0:1:2] < [0:1:2.5], [0:1:2] == [0:1:2.5], [1:0] == [5:3]);
//// range-long
echo(len([for (i = [0:999999]) i])); echo(len([for (i = [0:1000000]) i]));
//// place
module m(
  a,
  b
)
{
  assert(false);
}
m();
//// place2
module m(a)

  assert(false);
m();
//// place3
module
  m
  (a) { b = 1;

  assert(false); }
m();
