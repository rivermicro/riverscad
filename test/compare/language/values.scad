//// numbers-printed
echo(0, -0, 1, 1.5, 100000, 999999, 1000000, 1234567, 0.1 + 0.2, 1/3, 1e-5, 0.0001234567, 1e-6, 123456.7, 1e100, -1e-100, 1/0, -1/0, 0/0, 3.0, 1e21, 12345.678, 0.000012345678);
echo(str(1/3), str(1e6), str([1.5, "a", true, undef, [1:2]]), 2.5e-7, 1.0000001, 0.99999999, 999999.5, 999999.4);
//// strings-printed
echo("a\"b\\c\n\t\r", ["a\"b\\c\n\t"], "é😀", str("a\"b"), str(["a\"b"]), str("a", 1, [2, "b"], true, undef), str(), str([]), "");
//// ranges-printed
echo([1:3], [1:2:5], [0:0.1:0.3], str([1:3]), [[1:2], 3], [5:1], [5:-1:1], [1:0:5], [undef:3], ["a":"b"], [1:undef:3], [0:1e7]);
//// arithmetic-types
echo(1 + "a", "a" + "b", [1, 2] + [3, 4], [1, 2] + [3, 4, 5], [1, "a"] + [2, 3], true + 1, undef + 1, [1] + 1);
echo("a" - 1, [1, 2] - [1, 1], [[1, 2], [3]] - [[1, 1], [1]], -[1, [2, "a"]], -"a", -true, -undef, -[], +"a");
//// multiplication
echo(2 * [1, 2], [1, 2] * 2, [1, 2, 3] * [4, 5, 6], [[1, 2], [3, 4]] * [5, 6], [5, 6] * [[1, 2], [3, 4]], [[1, 2], [3, 4]] * [[5, 6], [7, 8]]);
echo([1, 2] * [1, 2, 3], "a" * 2, 2 * "a", [1, "a"] * 2, [] * 2, [] * [], [[1, 2], [3]] * [1, 2], [[1, 2], [3, 4]] * [[1, 2, 3]], [[]] * [[]], [1, "a"] * [1, 2], true * 2, [[1, 2], [3, 4]] * ["a", 1]);
//// division
echo([2, 4] / 2, 2 / [1, 2], [[2, 4], 6] / 2, 1 / "a", [1] / [1], "a" / 2, [1, "a"] / 2, 5 % 3, -5 % 3, 5.5 % 2, 5 % 0, 5 % -3, [5] % 3, "a" % 2, 2 ^ 0.5, [1] ^ 2, 2 ^ "a", 0 ^ 0, (-8) ^ (1/3));
//// comparison
echo(1 < 2, "a" < "b", "a" < 1, true < false, false < true, [1, 2] < [1, 3], undef < 1, undef == undef, undef < undef, 1 == 1.0, 1 == true, "1" == 1, [1, 2] == [1, 2], [] == [], [1:3] == [1:3], [1:3] < [1:4], [1:3] == [1, 2, 3]);
echo("a" <= "a", "a" >= "b", true >= true, 1 != "1", [1] != [1], undef != 1, [1, "a"] < [1, 2], [1] < [1, 2], "ab" < "abc", 0/0 == 0/0, 0/0 != 0/0, 0/0 < 1, [0/0] == [0/0], 1 > 2, 2 >= 2, [2] > [1]);
//// function-equality
f = function(x) x; g = function(x) x; echo(f == f, f == g, f < g, f == 1, f != g, f + 1);
//// logic
echo(!1, !0, !"", !"a", ![], ![0], !undef, ![1:0], !(0/0), !(function(x) x), 1 && 2, 0 || "a", undef || false, "" || [], 1 && undef);
echo(true && f(1), false && f(1), true || f(1));
//// truth
echo([for (x = [0, -0, 1, "", "0", [], [[]], undef, true, 0/0, [1:0], 1/0]) x ? "t" : "f"]);
//// bitwise
echo(5 & 3, 5 | 3, ~5, 1 << 4, 256 >> 2, 1.7 | 0, -1 & 255, 1 << 64, 1 << -1, 1 >> -1, 1 << 63, -8 >> 1, "a" | 1, ~"a", 1 << 1.5, 1e20 | 1, 1 | undef, [1] & 1, ~undef, 1 >> 70);
//// index
echo([1, 2, 3][0], [1, 2, 3][3], [1, 2, 3][-1], [1, 2, 3][1.9], [1]["a"], "abc"[1], "abc"[5], "aé😀b"[2], undef[0], 5[0], [1:3:9][0], [1:3:9][1], [1:3:9][2], [1:3:9][3], true[0], [1, 2][true], [1, 2][undef], [1,2][0/0], "abc"[-1], "abc"["a"]);
//// members
a = [1, 2, 3, 4, 5]; echo(a.x, a.y, a.z, a.w, a.foo, "abc".x, [1].y, 5 .x, undef.x, [1:2:7].begin, [1:2:7].step, [1:2:7].end, [1:2:7].x, a.$x);
//// swizzle
a = [1, 2, 3, 4]; echo(a.xy, a.zyx, a.xx, a.rgba, a.rg, a.xr, a.xyzw, a.xyzwx, a.r, a.g, a.b, a.a, [1, 2].xyz);
//// ternary
echo(undef ? 1 : 2, [] ? 1 : 2, 0 ? f(1) : 3);
//// undefined-operations
a = "s"; b = [1]; c = true; echo(a + b, b + a, c + c, a * b, b * c, a / b, a - a, -c, a ^ 1, a % 1, [1:2] + 1, [1:2] * 2, -[1:2]); x = undef; echo(x + 1, x * x, x - x, x / 1, x % 1, x ^ 1, x < 1, x <= 1, x > 1, x >= 1);
//// comparison-undefined
echo([1, 2] < 3, 1 < "a", "a" > true, [1:2] < 1, [1:2] <= [1:2], [1:2] > [1:2], [1:2] >= [0:2], true <= 2, undef >= undef, [1, undef] < [1, 2], [[1], 2] < [[1], 3]);
//// vector-negative
echo(-[1, -2], -[[1], [-2, [3]]], -[undef], [-0], -0, 0 * -1, [0 * -1]);
//// long-numbers
echo(16777217, 4294967296, 0.1, 100.125, 1234.5678, 9.9999995, 0.00009999999, 99999.95, 4.9e-324, 1.7e308);
//// list-functions-printed
echo([function(x) x, 1], str([function(x) [x, "a"]])); echo(function(a, b = [1, "x"]) let(c = a) c ? [for (i = [0:a]) if (i > 1) i else each b] : -a.x[1](2));
//// range-iteration
echo([for (i = [0:0.1:0.5]) i], [for (i = [5:1]) i], [for (i = [1:0:3]) i], [for (i = [1:3]) i], [for (i = [3:-1:1]) i], [for (i = [0:0.3:1]) i], [for (i = [0:0.1:1]) i][10], len([for (i = [0:0.1:1]) i]), [for (i = [1/0:2]) i]);
//// range-too-many
for (i = [0:2000000]) echo(i); echo(len([for (i = [0:2000000]) i])); echo([for (i = [0:1:1/0]) i]); echo(len([each [0:3]]));
//// iterate-others
echo([for (i = 5) i], [for (i = "aé") i], [for (i = undef) i], [for (i = true) i], [for (i = []) i], [for (i = [[1, 2], [3]]) i], [for (i = function(x) x) 1]); for (i = 5) echo(i); for (i = "ab") echo(i); for (i = undef) echo(i); for () echo("once"); for (i = [1, 2], j = [i, 5]) echo(i, j);
//// each
echo([each 1, each "ab", each [1:3], each undef, each [[1, [2]], 3], each each [[1, [2]], [3]], each true, each []]);
//// comprehension-if-let
echo([for (i = [0:4]) let (j = i * i) if (j % 2 == 0) j else -j], [if (false) 1], [if (true) 1 else 2], [for (i = [0:2]) for (j = [0:i]) [i, j]], [for (i = [0:2], j = [0:i]) [i, j]], [let (a = 1) each [a, a + 1]]);
//// c-style-for
echo([for (i = 0, j = 5; i < 3; i = i + 1, j = j * 2) [i, j]], [for (i = 0; i < 3; i = i + 1) let (k = i) if (k != 1) k], [for (a = 1, b = a; b < 3; b = b + a, a = a + 1) [a, b]], [for (; false;) 1]);
//// c-style-for-endless
echo([for (i = 0; true; i = i + 1) 1]);
//// assert-echo-expression
a = assert(true) 5; b = echo("x", y = 2) 6; c = echo("z"); d = assert(1, "m"); echo(a, b, c, d); f = function(x) assert(x > 0, "neg") x; echo(f(1)); echo(f(-1)); echo("not reached");
//// echo-forms
echo(); echo(a = 1); echo(1, a = "b", [2]); echo("a") echo("b"); echo(undef); echo("line\nbreak"); echo(a = undef, b = [true]);
//// assert-module
assert(true); assert(1 == 1) echo("child"); assert(true, "x") cube(1); assert(0 > 1, str("bad ", 5)); echo("no");
//// assert-plain
assert(false);
//// assert-args
assert(condition = true, message = "m"); assert(message = "only"); echo(1);
//// assert-message-types
assert([], [1, "a"]);
//// assert-expression-text
x = 3; assert(x * 2 == 7 && !(x > 1) || [x, "s"][0] == undef, "m\"q");
//// assert-nested-trace
function f(x) = g(x); function g(x) = assert(x == 1, "want 1") x; module m() { a = f(2); echo(a); } module n() { m(); } n();
//// assert-in-children
module m() { children(); } m() { union() assert(false, "deep"); }
