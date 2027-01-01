//// trigonometry
echo([for (a = [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 270, 300, 330, 360, 390, -30, 720, 1e10]) [sin(a) == 0.5, sin(a), cos(a), tan(a)]]); echo(sin(30) == 0.5, cos(60) == 0.5, tan(45) == 1, sin(180) == 0, cos(90) == 0, sin(45) == sqrt(0.5), cos(45) == sin(45), tan(90), tan(-90), tan(270), tan(30) == sqrt(1/3), sin(60) == sqrt(3) / 2, sin(1/0), sin("a"), sin(undef));
//// inverse-trigonometry
echo(asin(0.5), acos(0.5), atan(1), asin(2), atan2(1, 1), atan2(0, -1), atan2(1, 0), atan2("a", 1), asin(1), acos(-1), acos(0), asin(0.5) == 30, acos(0.5) == 60, atan(1) == 45, atan2(1, 1) == 45, atan2(-1, -1), atan2(0, 0), atan(1/0), asin(sqrt(0.5)) == 45, acos(sqrt(3)/2) == 30, atan(sqrt(3)) == 60, atan2(sqrt(3), 1) == 60);
//// rounding
echo(round(2.5), round(-2.5), round(0.49999999999999994), floor(-1.5), ceil(-1.5), ceil(1.2), abs(-3), abs("a"), sign(-2), sign(0), sign("a"), round("a"), floor(undef), abs([1]), sign(0/0), round(1e20));
//// exponents
echo(sqrt(4), sqrt(-1), exp(1), ln(0), ln(-1), ln(10), log(1000), log(0), pow(2, 3), pow(2, 0.5), pow(-8, 1/3), pow(0, 0), pow("a", 1), pow(2), exp("a"), sqrt([1]), log(8, 2), ln());
//// min-max
echo(min(1, 2), max(1, 2), min([3, 1, 2]), max([3, 1, 2]), min(1), max("a"), min(), max([]), min([]), min("a", 1), min(1, "a"), max([1, "a"]), max([1, 2], [3]), max([1, 2], 3), min([[1, 2], [3]]), min(undef, 1), max(0/0, 1), max(1, 0/0), min([1:3]), min(true, false));
//// norm-cross
echo(norm([3, 4]), norm([1, 2, 3, 4]), norm([]), norm(1), norm([1, "a"]), norm([[1]]), cross([1, 0, 0], [0, 1, 0]), cross([1, 2], [3, 4]), cross([1, 2], [1, 2, 3]), cross([1, "a", 1], [1, 2, 3]), cross(1, 2), cross([1], [1]), cross([1, 2, 3, 4], [1, 2, 3, 4]), cross([1, 2, 1/0], [1, 2, 3]), norm());
//// len
echo(len([1, 2]), len("aé😀"), len(5), len(undef), len([1:5]), len(""), len([]), len(true), len(function(x) x));
//// concat
echo(concat([1], [2, 3]), concat(1, [2]), concat(), concat([[1]], "a"), concat([1:3]), concat(undef), concat("ab", "c"), concat([], []));
//// chr-ord
echo(chr(65), chr([65, 66]), chr(65, 66, [67]), chr([65:70]), chr(-1), chr(0), chr("a"), chr(1e9), chr(8364), chr(128512), chr(), chr(55296), chr(65.9), ord("A"), ord("€x"), ord(""), ord(5), ord("😀"), ord(), ord("a", "b"), ord([1]), chr(undef), chr([undef, 65]), chr(1114112), chr(1114111) == "");
//// types
echo([for (x = [undef, true, 1, "a", [1], [1:2], function(x) x, 0/0, 1/0, []]) [is_undef(x), is_bool(x), is_num(x), is_string(x), is_list(x), is_function(x)]]); echo(is_undef(), is_num(1, 2), is_undef(nope), is_undef($nope), is_num(nope), is_undef(nope[0]), is_undef(nope + 1), is_function(f), is_function(sin));
//// str
echo(str(1, "a", [1, "b"], true), str(a = 1), str("a", b = 2), str(undef), str([undef]), str(1.23456789), str(123456789), str(-0.0000001), str([[["x"]]]), str(1 == 1));
//// lookup
t = [[0, 0], [10, 100], [20, 50]]; echo(lookup(5, t), lookup(-1, t), lookup(30, t), lookup(10, t), lookup(15, t), lookup(5, []), lookup("a", t), lookup(5, [[20, 5], [0, 1], [10, 3]]), lookup(5, [[1, 2, 3], [9, 4]]), lookup(5, [1, 2]), lookup(5, "a"), lookup(1/0, t), lookup(0/0, t), lookup(5, [[0, 1], ["a", 2], [10, 3]]), lookup(5), lookup(5, [[1, "a"], [9, 3]]), lookup(3, [[3, 1], [3, 2]]), lookup(5, [["a", 1]]));
//// search-strings
echo(search("a", "abcabc"), search("a", "abcabc", 0), search("abc", "aabbcc"), search("abc", "aabbcc", 0), search("abe", "abcd"), search("abe", "abcd", 0), search("a", "bcd"), search("a", "bcd", 0), search("abc", "aabbcc", 1), search("abc", "aabbcc", 2), search("", "abc"), search("a", ""), search("é", "aéb"), search("a", "aaa", 2));
//// search-tables
t = [["a", 1], ["b", 2], ["c", 3], ["d", 4], ["a", 5], ["b", 6], ["c", 7], ["d", 8], ["e", 9]]; echo(search("abc", t), search("b", t), search("abc", t, 0), search("abcz", t, 1), search("abc", t, 2), search("ab", t, 0, 0), search(5, t, 0, 1), search([5], t, 1, 1), search(["a"], t), search([["a", 1]], t), search(3, [1, 3, 3]), search(3, [1, 3, 3], 0), search([3, 1], [1, 3, 3]), search([3, 1], [1, 3, 3], 0), search([3, 9], [1, 3, 3], 1), search([3, 9], [1, 3, 3], 0), search(9, [1, 2]), search("zz", t));
//// search-odd
echo(search(1), search(), search(undef, [1]), search([], [1]), search("a", [1, 2]), search("a", [["b"], []]), search(1, [[1, 2], [3, 1]], 0, 1), search(1, 5), search("a", 5), search(true, [true]), search([true], [true]), search([undef], [undef]), search([[1, 2]], [[1, 2], [3]]), search("a", ["a", "b"]), search(["ab"], ["ab", "b"]), search("ab", ["ab", "b"]), search(["ab"], [["ab", 1], ["b", 2]]), search("a", [["a"], ["ab"]]), search(1, [1, 1, 1], 2), search([1], [1, 1, 1], 2), search("a", t = "aaa", 0));
//// rands
echo(rands(0, 1, 3, 42), rands(0, 10, 2, 42), rands(5, 5, 2, 1), rands(1, 0, 2, 1), rands(0, 1, 0, 1), rands(0, 1, -1, 1), rands(0, 1, 2.7, 1), rands(0, 1, 2, 1.5), rands(-5, 5, 4, 0), rands("a", 1, 1, 1), rands(0, 1), rands(0, 1, 1, "a"), rands(0, 1/0, 1, 1), len(rands(0, 1, 5))); echo(rands(0, 1, 2, -3), rands(0, 1, 2, 1e10), rands(0, 1e6, 3, 7)[1] * 1);
//// rands-continue
a = rands(0, 1, 2, 5); b = rands(0, 1, 2); c = rands(0, 1, 2, 5); d = rands(0, 1, 2); echo(a, b, c, d, a == c, b == d);
//// rands-exact
r = rands(0, 1, 4, 42); for (x = r) { m = x * 4294967296; echo(floor(m / 65536), m % 65536); } q = rands(-3, 8, 700, 9); echo(q[0], q[310], q[311], q[312], q[622], q[623], q[624], q[699]);
//// version
echo(version(), version_num(), version(1), version_num([2019, 5, 0]), version_num("a"));
//// math-constants
echo(PI, PI == 3.141592653589793, INF, NAN);
//// wrong-types
echo(sin([1]), cos("a"), len(), concat(a = 1), abs(), norm("a"), atan2(1), pow(1, 2, 3), is_undef(1, 2), parent_module("a"), parent_module(-1), ord(undef), log("a"), floor(), chr(a = 65), cross([1, 2, 3]), lookup(), exp(), sign(), rands(), version_num(1));
//// import-function
a = import("nothing.json"); echo(a); b = import("x.stl"); echo(b);
//// object
o = object(a = 1, b = [1, "x"]); echo(o, o.a, o["b"], o.c, is_object(o), len(o), has_key(o, "a"), has_key(o, "z"), str(o), o == object(a = 1, b = [1, "x"])); for (k = o) echo(k); echo([for (k = o) o[k]], object(o, c = 3), object(o, a = undef), object([["x", 1], ["y", 2]]), object(), object(o, [["a"]]), o ? 1 : 2);
//// dxf
echo(dxf_dim(file = "nothing.dxf", name = "a"), dxf_cross(file = "nothing.dxf"));
//// textmetrics
echo(textmetrics("abc")); echo(textmetrics("Ag", size = 20, halign = "center").size); echo(fontmetrics());
//// named-builtins
echo(atan2(x = 1, y = 2), norm(v = [3, 4]), lookup(table = [[0, 0], [1, 1]], key = 0.5), cross(a = [1, 2], b = [3, 4]));
//// dollar-args-to-builtins
echo(sin(30, $fn = 3), max(1, $x = 9), str(1, $a = 2));
