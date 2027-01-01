//// trigonometry
function up(x, e = 0) = x < 1 ? up(x * 2, e - 1) : [x, e]; function down(x, e = 0) = x >= 2 ? down(x / 2, e + 1) : up(x, e);
function bits(x) = !(x * 0 == 0) || x == 0 ? x : let(n = down(abs(x)), a = n[0] * 131072, b = (a - floor(a)) * 262144, c = (b - floor(b)) * 262144) [sign(x), n[1], floor(a), floor(b), floor(c)];
for (x = [1, 7.3, 15, 20, 22.5, 29.999, 36, 44.7, 45.3, 50, 59, 60.5, 67.5, 72, 75, 80, 89.9, 100, 117.2, 133, 168, 199, 211.7, 255, 260, 279, 299.3, 345, 359.9, 371, -12.3, 1234.5, 1e7 + 0.1, 0.0001]) { echo(x, sin = bits(sin(x))); echo(x, cos = bits(cos(x))); echo(x, tan = bits(tan(x))); }
//// inverse
function up(x, e = 0) = x < 1 ? up(x * 2, e - 1) : [x, e]; function down(x, e = 0) = x >= 2 ? down(x / 2, e + 1) : up(x, e);
function bits(x) = !(x * 0 == 0) || x == 0 ? x : let(n = down(abs(x)), a = n[0] * 131072, b = (a - floor(a)) * 262144, c = (b - floor(b)) * 262144) [sign(x), n[1], floor(a), floor(b), floor(c)];
for (x = [0.01, 0.1, 0.2, 0.3, 0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 0.99, 0.999999, -0.33, -0.77, 1 - 1e-15]) { echo(x, asin = bits(asin(x))); echo(x, acos = bits(acos(x))); echo(x, atan = bits(atan(x * 3))); echo(x, atan2 = bits(atan2(x, 0.4)), bits(atan2(0.3, -x)), bits(atan2(-x * 5, -2))); }
echo([for (a = [-360:7:720]) [bits(asin(sin(a))), bits(acos(cos(a))), bits(atan(tan(a))), bits(atan2(sin(a), cos(a))), bits(atan2(5 * sin(a), 5 * cos(a)))]]);
//// other-functions
function up(x, e = 0) = x < 1 ? up(x * 2, e - 1) : [x, e]; function down(x, e = 0) = x >= 2 ? down(x / 2, e + 1) : up(x, e);
function bits(x) = !(x * 0 == 0) || x == 0 ? x : let(n = down(abs(x)), a = n[0] * 131072, b = (a - floor(a)) * 262144, c = (b - floor(b)) * 262144) [sign(x), n[1], floor(a), floor(b), floor(c)];
for (x = [0.1, 0.5, 0.7, 1.1, 2, 3.3, 7, 10, 25.5, 123.456]) { echo(x, exp = exp(x), ln = ln(x), log = log(x), sqrt = bits(sqrt(x))); echo(x, pow = bits(pow(x, 1.7)), bits(pow(x, 3)), bits(x ^ -2), bits(x ^ 0.5), log = log(3, x)); echo(x, norm = bits(norm([x, 1.3])), bits(norm([x, 2.1, 0.7])), bits(norm([x, x, x, 5.1])), bits(x % 0.3), bits(cross([x, 1.1, 0.3], [0.9, x, 0.2])[1])); }
echo([for (r = rands(-3, 7.7, 20, 5)) bits(r)]); echo([for (i = [0:0.1:2]) bits(i)], [for (i = [3.3:-0.7:-9]) bits(i)]); echo(bits([1.1, 2.2, 3.3] * [0.7, 0.3, 0.9]), bits(([[1.1, 2.2], [0.3, 0.4]] * [[0.7, 0.3], [0.1, 0.2]])[0][1]), bits(lookup(0.37, [[0.1, 0.3], [0.9, 7.7]])));
//// exact-rounding
function up(x, e = 0) = x < 1 ? up(x * 2, e - 1) : [x, e]; function down(x, e = 0) = x >= 2 ? down(x / 2, e + 1) : up(x, e);
function bits(x) = !(x * 0 == 0) || x == 0 ? x : let(n = down(abs(x)), a = n[0] * 131072, b = (a - floor(a)) * 262144, c = (b - floor(b)) * 262144) [sign(x), n[1], floor(a), floor(b), floor(c)];
echo([for (i = [1:200]) bits(sin(i * 1.8037))]); echo([for (i = [1:200]) bits(cos(i * 1.8037))]); echo([for (i = [1:200]) bits(atan2(i, 77.7))]); echo([for (i = [1:200]) bits(acos(i / 201))]); echo([for (i = [1:200]) bits(asin(i / 201))]); echo([for (i = [1:200]) bits(tan(i * 1.17))]); echo([for (i = [1:200]) bits(pow(i, 1 / 3))]);
//// round-angles
e = 2.220446049250313e-16;
function snaps(f, a) = [for (j = [0:1:24]) let(d = pow(1.5, j) * 2 * e, r = f(a, d)) if (r == a) j];
function last_(v) = len(v) == 0 ? "never" : [len(v), v[len(v) - 1]];
f2 = function(a, d) atan2(sin(a) * (1 + d), cos(a));
f1 = function(a, d) atan(tan(a) * (1 + d));
fa = function(a, d) asin(sin(a) * (1 + d));
fc = function(a, d) acos(cos(a) * (1 + d));
for (a = [1, 2, 7, 20, 50, 80, 89, 115, 170]) echo(a, atan2 = last_(snaps(f2, a)), atan = last_(snaps(f1, a)), asin = last_(snaps(fa, a)), acos = last_(snaps(fc, a)));
for (a = [1, 2, 7, 20, 50, 80, 89, 115, 170]) echo(a, 0.5, atan2 = last_(snaps(f2, a + 0.5)), atan = last_(snaps(f1, a + 0.5)), asin = last_(snaps(fa, a + 0.5)), acos = last_(snaps(fc, a + 0.5)));
