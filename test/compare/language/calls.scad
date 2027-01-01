//// trace-function-argument
function f(x) = x; function g() = assert(false);
a = f(
  g());
//// trace-builtin-function
function g() = assert(false);
echo(max(1, g()));
//// trace-default
module m(a = assert(false)) {}
m();
//// trace-module-argument
module m(a) {}
m(assert(false));
//// trace-builtin-module-argument
union() cube(assert(false));
//// trace-if
if (true)
  if (assert(false)) cube(1);
//// trace-for
for (i = [1, 2])
  assert(i < 2);
//// trace-for-value
for (i = assert(false)) cube(1);
//// trace-let
let (a = assert(false)) cube(1);
//// trace-let-expression
a = let (b = assert(false)) 1;
//// trace-comprehension
a = [for (i = [1:3]) assert(i < 2) i];
//// trace-local-assignment
module m() { a = assert(false); }
m();
//// trace-child-assignment
union() { a = assert(false); }
//// trace-echo-expression
a = echo(assert(false)) 1;
//// trace-function-literal
f = function(x) assert(x > 1) x; a = f(0);
b = (function(x) assert(false) x)(1);
//// trace-vector-operators
function g() = assert(false); a = [1, 2 + g()];
//// trace-long
function f(n) = n == 0 ? assert(false, "deep") : 1 + f(n - 1); echo(f(30));
//// trace-modules-long
module m(n) { if (n == 0) assert(false, "deep"); else m(n - 1); } m(25);
//// trace-children-deep
module a() { children(); } module b() a() children(); b() b() assert(false);
//// trace-dollar-argument
module m() { echo($x); } m($x = assert(false));
//// trace-c-for
a = [for (i = 0; assert(i < 2) true; i = i + 1) i];
//// trace-tail-call
function f(n) = n == 0 ? assert(false) : f(n - 1); echo(f(5));
//// trace-intersection-for
intersection_for(i = [1, 2]) assert(i < 2);
//// deep-recursion
function f(n) = n == 0 ? 0 : 1 + f(n - 1); echo(f(1000)); echo(f(2000)); echo(f(4000)); echo("more"); echo(f(8000));
//// endless-recursion
function f(n) = 1 + f(n + 1); echo(f(0)); echo("after");
//// endless-recursion-module
module m() m(); m(); echo("after");
//// endless-recursion-tail
function f(n) = f(n + 1); echo(f(0)); echo("after");
//// tail-recursion
function f(n, s = 0) = n == 0 ? s : f(n - 1, s + n); echo(f(100000)); function g(n, s) = let (m = n - 1) n == 0 ? s : assert(true) g(m, s + 1); echo(g(50000, 0)); function h(n) = n == 0 ? "h" : k(n - 1); function k(n) = n == 0 ? "k" : h(n - 1); echo(h(100001));
//// deep-modules
module m(n) { if (n > 0) m(n - 1); else echo("bottom"); } m(100); m(300);
//// deep-function-literal
f = function(n) n == 0 ? 0 : 1 + f(n - 1); echo(f(500)); echo(f(3000));
//// deep-lists
function f(n) = n == 0 ? [] : [f(n - 1)]; x = f(300); echo(len(x)); function d(l) = len(l) == 0 ? 0 : 1 + d(l[0]); echo(d(x));
//// dollar-in-children
module a() { b() echo($children); } module b() { children(); } a() { cube(1); cube(2); cube(3); }
//// dollar-builtin-argument
union($fn = 50) { sphere(1); } translate([1, 0, 0], $fn = 7) { sphere(1); cube($q); } for (i = [1], $fn = 9) sphere(1); union($q = 3) echo($q); linear_extrude(1, $fn = 5) circle(1); color("red", $fn = 3) sphere(1); group($z = 1) echo($z); if (true) echo($z);
//// dollar-default-argument
$v = 1; module m(a = $v, $v = 5) { echo(a, $v); } m(); m($v = 7); function f(a = $v) = a; echo(f($v = 3)); module n($w, x = $w) echo(x); n(4);
//// dollar-argument-order
$v = 1; module m(a) { echo(a, $v); } m($v = 2, a = $v); function f(a, $v) = [a, $v]; echo(f($v = 2, a = $v));
//// dollar-scope-exit
module m() { $v = 2; } $v = 1; m(); echo($v); union() { $v = 3; echo($v); } echo($v); module k() { $v = 4; children(); echo($v); } k() { $v = 5; echo($v); }
//// dollar-unset
module m() { echo($zz); } m(); m($zz = undef); echo(is_undef($zz));
//// dollar-t
echo($t); $t = 0.5; echo($t);
//// include-and-use
include <inc.scad>
use <lib.scad>
echo(a, b); incm(); libm(); libf = 3; echo(libfn(2)); echo(hidden); hiddenm(); echo(is_undef(top));
//== inc.scad
a = 1; b = a + 1; module incm() echo("inc", a, b); echo("inc top"); cube(1);
//== lib.scad
top = echo("evaluating") 7; $d = 5; module libm() { echo("lib", top, $d); other(); } module other() echo("other"); function libfn(x) = x * top; echo("not shown"); cube(9);
//// use-redefines
module m() echo("main"); use <lib.scad>
m(); n(); echo(f()); function f() = "main f";
//== lib.scad
module m() echo("lib m"); module n() m(); function f() = "lib f";
//// use-order
use <a.scad>
use <b.scad>
m(); echo(f());
//== a.scad
module m() echo("a"); function f() = "a";
//== b.scad
module m() echo("b"); function f() = "b";
//// use-nested
use <a.scad>
m(); n(); echo(x); inc();
//== a.scad
use <b.scad>
include <c.scad>
module m() n();
//== b.scad
module n() echo("b");
//== c.scad
x = 5; module inc() echo("c", x);
//// use-dollar
use <a.scad>
$v = 1; m(); m($v = 3); $fn = 30; s();
//== a.scad
$v = 2; $fn = 10; module m() echo($v); module s() sphere(1);
//// use-several-calls
use <a.scad>
m(1); m(2); echo(f(1), f(2));
//== a.scad
t = echo("top") 1; u = t + 1; module m(x) echo(x, u); function f(x) = x + u;
//// use-inside-include
include <a.scad>
m(); k();
//== a.scad
use <b.scad>
module k() m();
//== b.scad
module m() echo("b");
//// use-error-inside
use <d/a.scad>
m();
//== d/a.scad
module m() { echo(zz); n(1); }
module n() assert(false);
//// use-variable-function
use <a.scad>
echo(f(1));
//== a.scad
f = function(x) x; function g(x) = x;
//// include-override
include <a.scad>
x = 2; show();
//== a.scad
x = 1; y = x * 10; module show() echo(x, y);
//// include-redefine
include <a.scad>
function f() = "main"; module m() echo("main"); m(); echo(f());
//== a.scad
function f() = "inc"; module m() echo("inc"); m(); echo(f());
//// missing-files
include <nope.scad>
use <nope2.scad>
use <nope.ttf>
echo(1);
//// lines
a = [1,
  2 +
  "x",
  nope,
  nope2(1)];
b =
  nope3
  + 1;
echo(
  nope4,
  a.x
    + "s");
cube(
  "a"
);
m(
 1);
function f(x)
  = x
  + "y";
c = f(
  2);
translate("q")
  rotate("r")
    cube("s");
if (1 +
  "s") {}
d = "a" * 1
  * 2;
e = nope5
  (1);
e2 = nope6 [0]
  .x + 1;
//// repeated-warnings
for (i = [1:5]) echo(nope); for (i = [1:3]) cube("a"); echo([for (i = [1:4]) nope2]);
//// comma-args
module m(a, b) echo(a, b); m(b = 1, 2); m(2, b = 1); m(a = 1, b = 2, 3); m(1, 2, c = 3, 4);
//// user-module-name-children
module children() echo("mine"); children();
//// module-argument-scope
x = 1; module m(x) { module n() echo(x); n(); x2 = x; echo(x2); } m(5); module p() { y = 1; if (true) { y = 2; echo(y); } echo(y); } p();
//// parameter-overwritten
module m(a, b) { a = b; b = 2; c = 1; echo(a, b); } m(1, 3); module n(a) { a = a + 1; echo(a); } n(1); module k(a = 2) { a = 3; echo(a); } k(); module l($a) { $a = 3; } l(1);
//// nested-function-scope
module m(n) { function sq() = n * n; k = sq(); echo(k); } m(3); n = 10; echo(sq());
//// function-sees-later-variable
function f() = later; a = f(); later = 5; echo(a, f()); module m() { function g() = b; x = g(); b = 2; echo(x, g()); } m(); b = 100;
//// call-results
function f() = function(x) [x, function(y) x + y]; echo(f()(2)[0], f()(2)[1](3)); echo((function(a, b = a) [a, b])(1)); echo([function(x) x * 2][0](4)); echo((1)(2)); x = 5; echo(x(1)); echo("s"(1)); echo([1](0)); echo((undef)(1));
//// function-literal-arguments
f = function(a, b = 5) [a, b]; echo(f()); echo(f(1, 2, 3)); echo(f(b = 1)); echo(f(c = 1)); echo(f(a = 1, a = 2)); echo(f(1, $x = 2));
//// same-name-everywhere
a = 1; function a(x) = x + 1; module a(x) echo(a(x), a); a(a);
