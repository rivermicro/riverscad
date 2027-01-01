//// both-set
module a() { $v = 1; b() echo($v); } module b() { $v = 2; children(); } a();
//// both-set-by-argument
module a($v) { b($v = 2) echo($v); } module b() { children(); } a($v = 1);
//// both-set-let
module a() { let($v = 1) b() echo($v); } module b() { let($v = 2) children(); } a();
//// lexical-after-dynamic
module a() { $v = 1; b() { c() echo($v); } } module b() { $v = 2; children(); } module c() { children(); } a();
//// children-count
module a() { b() { echo($children); echo("2nd"); } } module b() { echo($children); c() children(); } module c() { echo($children); children(); } a() { cube(1); cube(2); cube(3); }
//// children-count-function
function n() = $children; module a() { echo(n()); b() echo(n(), $children); } module b() { children(); } a() { cube(1); cube(2); }
//// children-count-default
module a(n = $children) echo(n, $children); a() { cube(1); cube(2); }
//// children-count-nested-module
module a() { module i() echo($children); i(); i() cube(1); } a() { cube(1); cube(2); }
//// children-of-outer
module a() { module i() children(); i() children(); } a() echo("a child");
//// children-in-nested-module
module a() { module i() children(); i(); } a() echo("a child");
//// children-assign
module a() { $children = 7; echo($children); children(0); } a() echo("x");
//// parent-modules-variable
module a() { b() echo($parent_modules); } module b() children(); a(); function p() = $parent_modules; module c() echo(p()); c();
//// function-dollar
function f($a) = g(); function g() = $a; echo(f(1), f($a = 2), g()); function h() = let($a = 5) g(); echo(h());
//// function-argument-dollar-sees-caller
function f(x) = x; $a = 1; echo(f(let($a = 2) $a), $a); function k($a, b = $a) = [$a, b]; echo(k(9));
//// let-dollar-sequence
echo(let($a = 1, b = $a, $a = 2) [b, $a]); let($a = 1, b = $a) echo(b);
//// for-dollar
for ($i = [1, 2]) m(); module m() echo($i); echo([for ($i = [1:3]) f()]); function f() = $i * 2; echo([for ($i = 0; $i < 3; $i = $i + 1) f()]);
//// dollar-in-literal
f = function($a) g(); function g() = $a; echo(f(3)); h = function(x) $b; echo(h(1, $b = 4));
//// same-message
for (i = [1:12]) echo("same"); for (i = [1:12]) nope(); for (i = [1:3]) { for (j = [1:4]) echo("a"); echo(i); } for (i = [1:12]) echo(i % 2);
//// same-message-sources
for (i = [1:8]) cube("a"); for (i = [1:8]) cube("a"); x = [for (i = [1:9]) 1 + "a"]; for (i = [1:12]) sphere(1, $fa = 0);
//// child-scope-lexical
module a(x) { b(x + 1) { y = x; echo(x, y); } } module b(x) { y = 100; children(); } a(1);
//// child-function-scope
module a() { function f() = "a"; b() echo(f()); } module b() { function f() = "b"; children(); } a();
//// children-dollar-assign-child
module a() { children(0); children(1); } a() { $v = 1; echo($v); m(); } module m() echo($v);
//// child-assign-later-use
module a() children(); a() { echo(x); x = 5; }
//// scope-dollar-before
$v = 1; module m() { echo($v); $v = $v + 1; echo($v); } m(); union() { a = $v; $v = 7; b = $v; echo(a, b, $v); }
//// module-dollar-param-then-assign
module m($v) { $v = $v + 1; n(); } module n() echo($v); m(1);
//// missing-argument-then-dollar
module m(a, $b) { echo(a, $b); } $b = 3; m(); m(1, 2);
//// default-and-dollar
module m(a = $b, $b = 4) echo(a, $b); $b = 3; m(); m($b = 5);
//// file-names
use <sub/lib.scad>
include <sub/inc.scad>
m(); n(); echo(nope);
//== sub/lib.scad
module m() { echo(nope); }
//== sub/inc.scad
module n() { echo(nope); } echo(nope);
//// cause-in-first-line
echo(nope);
