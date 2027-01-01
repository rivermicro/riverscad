//// unknown-names
x = y; echo(x); echo(f(1)); m(); echo($q); z = z; echo(z);
//// last-assignment-wins
a = 1; echo(a); a = 2; b = a; a = 3; echo(a, b);
//// order-of-assignments
b = a; a = 1; echo(a, b);
//// assignment-place
a = 1; b = a + 1; a = b; echo(a, b);
//// module-scope
a = 1; module m(a) { echo(a); a = 5; echo(a); b = a; echo(b); } m(2); m();
//// module-param-order
module m(a = b, b = 2) { echo(a, b); } m(); m(b = 3); m(a = 1, 7); m(1, 2, 3); m(c = 3); m(1, a = 2); m(a = 1, a = 2);
//// function-param-order
function f(a = b, b = 2) = [a, b]; echo(f()); echo(f(b = 3)); echo(f(a = 1, 7)); echo(f(1, 2, 3)); echo(f(c = 3)); echo(f(1, a = 2)); echo(f(a = 1, a = 2));
//// default-sees
a = 10; module m(a = a, b = a) { echo(a, b); } m(); m(1); function f(a = a, b = a) = [a, b]; echo(f(), f(1));
//// dollar-params
module m() { echo($v); } module n($v = 2) { m(); } $v = 1; m(); n(); n(3); n($v = 4); m($v = 5); n($w = 3); function f() = $v; function g($v) = f(); echo(f(), g(7), f($v = 8));
//// dollar-dynamic
module m() { $v = 3; n(); children(); } module n() echo($v); $v = 1; m() n(); m() echo($v); m() { $v = 9; n(); }
//// dollar-assign-last
module m() { echo($v); } $v = 1; m(); $v = 2;
//// dollar-let
$v = 1; function f() = $v; echo(let($v = 2) f(), f()); let($v = 5) echo(f()); for ($v = [1, 2]) echo(f());
//// special-defaults
echo($fn, $fa, $fs, $t, $preview, $vpr, $vpt, $vpd, $vpf, $children, $parent_modules);
//// children-scope
a = 1; module m() { a = 2; children(); } m() echo(a); m() { a = 3; echo(a); } module q(a) m() echo(a); q(7);
//// children-variables
module m() { echo($children); children(1); children([0, 2]); children([0:2:2]); children(5); children(-1); children("x"); children([[1]]); children(1.7); children(undef); } m() { cube(1); cube(2); cube(3); }
//// children-none
module m() { echo($children); children(); children(0); } m(); m() {} m() { a = 1; }
//// children-if
module m() { echo($children); } m() { if (true) cube(1); if (false) cube(1); for (i = [1, 2]) cube(i); } m() cube(1); m() { cube(1); * cube(2); }
//// children-evaluated-each-time
module m() { children(); children(); } m() echo("x"); m() { a = echo("y") 1; echo(a); }
//// children-nested
module a() { b() children(); } module b() { echo($children); children(); } a() echo("in"); a() { echo("1"); echo("2"); }
//// children-outside
children(); echo($children);
//// parent-modules
module a() { b(); } module b() { echo($parent_modules, parent_module(0), parent_module(1), parent_module(2)); children(); } a(); b() b(); echo(parent_module(0));
//// parent-module-children
module a() children(); module b() echo($parent_modules, parent_module(0), parent_module(1)); a() b(); a() a() b();
//// function-vs-variable
f = function(x) x + 1; echo(f(1)); function g(x) = 1; g = function(x) 2; echo(g(0)); h = 5; function h(x) = 3; echo(h(0), h); echo(k(1)); k = 4; echo(k(1));
//// function-param-callable
function f(g) = g(2); echo(f(function(x) x * 10)); function g(x) = "outer"; echo(f(function(x) "inner")); echo(f(3));
//// closure
function mk(n) = function(x) x + n; a = mk(3); echo(a(4)); echo(a); b = function(x, y = 2) x + y * 3; echo(b, str(b)); echo(function() 1);
//// closure-dollar
$v = 1; f = function() $v; echo(let($v = 2) f()); g = let($v = 3) function() $v; echo(g());
//// recursion-local
f = function(n) n == 0 ? 0 : f(n - 1); echo(f(3)); echo(let(h = function(n) n == 0 ? "ok" : h(n - 1)) h(3));
//// nested-definitions
module m() { function f() = 2; module n() echo("inner", f()); n(); } function f() = 1; module n() echo("outer"); m(); n(); echo(f());
//// redefine-builtin
module cube(s) { echo("mine", s); } cube(3); function sin(x) = "mine"; echo(sin(3)); function len(x) = 42; echo(len([]));
//// duplicate-definitions
function f() = 1; function f() = 2; echo(f()); module m() echo(1); module m() echo(2); m();
//// let-module
let(a = 1, b = a + 1) { echo(a, b); cube(b); } let() cube(1); let(a = 1) echo(a); let(5) echo(1);
//// let-expression
echo(let(a = 1, b = a + 1, a = 7) [a, b]); echo(let(a = 1) let(a = a + 1) a); echo(let(c) c);
//// if-scope
if (true) { a = 1; echo(a); } else echo("no"); echo(a); if (0) echo(1); else echo(2); if ([]) echo(1); else echo(2); if ("") echo(1); else echo(2); if (undef) echo(1); else echo(2); if ([0]) echo(3);
//// block-scope
a = 1; { a = 2; echo(a); } echo(a); module m() { b = 1; { b = 2; } echo(b); } m();
//// group-scope
union() { a = 1; cube(a); } echo(a);
//// assign-in-children-sees-outer
a = 1; union() { b = a; a = 2; echo(a, b); }
//// overwritten-warnings
module m() { a = 1; a = 2; } m(); union() { b = 1; b = 2; } $fn = 1; $fn = 2; c = 1;
c = 2;
//// unused-warnings
module m(a) {} m(1, 2); m(b = 1); cube(1, q = 3); cube(1, true, 5); echo(len([], 2)); echo(sin()); echo(sin(x = 1)); sphere(foo = 1, 2);
//// number-args-named
echo(pow(2, exponent = 3)); echo(max(a = 3, 2)); echo(len(v = [1]));
