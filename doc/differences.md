# Differences from OpenSCAD

Where our own engine ([phase-2.md](phase-2.md)) deliberately does something else than the
OpenSCAD version that we compare it with. Anything else that differs is a bug.

## Syntax

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| A file that ends in a `//` comment, without a line break after it, and is included | The comment goes on in the line after `include <...>`, and hides what is there | The comment ends with its file | Code would vanish without a message |
| Numbers too small to be exact, such as `1e-310` | Syntax error | Accepted | Harmless, and OpenSCAD itself accepts `4.9e-324` |
| Error messages | "syntax error" and a line | What was expected, and the exact place. Goes on and reports further mistakes | More helpful |

## Language

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| Source files that are not valid UTF-8 | Characters are taken as they are | The invalid ones become `�` | VS Code does the same |
| `ln()`, `exp()` and `log()` | | Can differ in the 16th digit | JavaScript's own functions |
| `tan()` of more than 10^12 degrees | Loses accuracy | Exact to all digits shown | Harmless |
| Deep recursion, such as a function that calls itself 200 times | The preview crashes and stays grey until it is reopened | Works up to about 600 calls, or any number of tail calls; after that it is an error with the place | A worker has a small stack |
| Lines in messages, after text with characters such as `ü` or `☠` in a file name or string | Too high | Right | |
| `echo` of text with line breaks | The log shows the first line | The log shows all lines | OpenSCAD's output is read line by line |
| After an error | The shape is still built, which can give more messages | Stops | It would not be shown |

## Shapes

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| `hull()` and `minkowski()` | Often miss a corner, so the shape is up to 3% too small. Some models fail | Exact: nothing sticks out of the hull | Checked against sizes worked out by hand, and by testing that all points are inside |
| Parts that only touch along a side | Sometimes leave a wall without thickness inside, or a sheet where nothing should be | Joined, or nothing | Rounding decides which it is |
| Flat parts that touch in a single point | One outline | Two outlines | The same shape |
| `polyhedron()` that is not closed, combined with others | Three messages about "NotManifold", without a place | One error, with its line | More helpful. In both, it is shown if it stands alone |
| `polyhedron()` with faces the wrong way round | The same message, and sometimes the wrong shape | One warning with its line; the faces are turned | More helpful |
| Some `polyhedron()` faces with four corners that are not in a plane | | The other diagonal, in rare cases | We do not know the exact rule |
| `hull()` of points that are all in one plane | A flat shape | Nothing | It has no volume |
| Warnings about scaling by zero, and errors of `rotate_extrude()` | Without a place | With the line | More helpful |
| `color()` on flat shapes | Lost | Shown. Later colours cover earlier ones | More useful |
| A colour that only says how transparent it is | Black, with a warning about colours | No colour | |
| The same `render()` part, with and without an empty `group()` in it | One can be shown in place of the other | Each its own | OpenSCAD mixes them up |
| Shapes that pass through themselves, such as a thin one with much twist and few slices, combined with others | Undefined | Undefined, and can be another result | There is no right one |
| Shapes in the same place with different colours | One of the colours | Can be another one | Neither is right |
| `$fn` of infinity in `linear_extrude()` with a twist | Never ends | One slice | |
| Negative or tiny `$fn`, `$fa` and `$fs` in `text()` and `offset()` | No warning | The same warning as for other shapes | |

OpenSCAD's engine is not always consistent with itself: for some models with `minkowski()` or
`hull()`, the triangles, the volume or even whether it fails depend on things like the length of
the file's name.

## Text

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| Fonts with hints for small screen sizes | Letters are up to 0.008 mm off at size 10 | Drawn as designed. The bundled fonts are the same in both | Hints make no sense at this size |
| Some fonts, such as older versions of Amiri | Crash the engine | Drawn | |
| A font file that is damaged | Warned about without a place, or not at all | With the line | More helpful |
| Accents in columns (`direction="ttb"`), if the font does not say where they go | Far away from their letter | On their letter | |
| Overlapping letters, in some fonts | Cancel each other out | United | |
| `:lang=` in the name of a font | Prefers a font for that language, if the name is unknown | Ignored | Rarely used |
| Indic, Khmer and similar scripts | Letters change their shape and order | One letter after the other, so words look wrong | The bundled fonts do not have them. It can be added if needed |

## Imported files

Damaged files always give a warning that says what is wrong, and where. In OpenSCAD, many of them
crash the engine or give an empty or broken shape without a message. All messages about files have
the line of the `import()`.

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| A file that is not there | Worded in another way for each format, sometimes as an error | Always the same warning | |
| `dpi` below 0.001 | The same, with a garbled message | A readable warning | |
| STL: capital letters, or space before `solid` | Not read | Read | Other programs write them |
| STL: several solids in one file | Only the first is read | The same, with a warning | |
| STL, OFF: points at infinity | A broken shape | An error | |
| OFF: no number of edges | Not read | Read | It means nothing |
| OBJ: comments, negative numbers of points, colours after points, lines that go on in the next one | Crashes, or points go missing | Read | They are part of the format |
| 3MF: parts without a place of their own | Moved up by 1 | Not moved | Mistake in OpenSCAD |
| 3MF: parts in parts that are both moved and turned | In the wrong place | As the format says | Mistake in OpenSCAD |
| 3MF: mirrored parts | Inside out | Right way round | Mistake in OpenSCAD |
| `surface()` with a single row or column | A shape without thickness | Nothing | It has no volume |
| SVG: `use` of something that comes later or is not in `defs`, and `use` in `use` | Left out, or crashes | Drawn | Part of the format |
| SVG: lines that cross themselves | Holes where they cross | No holes | That is how they look |
| SVG: numbers written without spaces, arcs with radius 0, more after the end of a shape | Points go missing | Drawn | Part of the format |
| SVG: files that are not valid XML in small ways, such as a second root | Not read | Read | |
| DXF: `scale` with ellipses, or with blocks in blocks | Applied twice | Applied once | Mistake in OpenSCAD |
| DXF: `origin` with ellipses | Changes their shape | Only moves them | Mistake in OpenSCAD |
| DXF: blocks that use blocks defined later | Left out | Drawn | AutoCAD writes them in any order |
| DXF: an entity with a number that cannot be read, such as `4,5` | Some of its numbers go into the next entity | Left out, with a warning | |
| DXF: tangles of open lines that share ends | | Can be closed in another way | There is no right one |
| `dxf_dim()` in a file with unknown entities | Warns about them each time | Does not | They do not matter there |

Left as they are, since models rely on them: bulges and widths of DXF polylines, and the colours and
units in AMF files and units in 3MF files, are ignored. So are fill and stroke colours in SVG files: closed shapes are
filled and open lines are drawn, whatever their style.

## Exported files

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| Points in OFF, OBJ, AMF, SVG and DXF files | 6 digits | 9 digits | More exact, which matters for large models |
| AMF | Warns that the format is old | Does not | You chose it |

## Parameters

| What | OpenSCAD | Ours | Why |
|---|---|---|---|
| Files with the line breaks of Windows | Limits and options are ignored | Used | |
| A `{` in the text of a value | Ends the list of parameters | Does not | It does not start a block |
| `"10"; // [10, 12]` | The options are numbers, and the value in the code is listed twice | They are text, like the value | Otherwise, choosing one has no effect in our panel |
| `-4; // [5]` | From 0 to 5 | From -4 to 5 | The value in the code is always allowed elsewhere |
| `//` in a description, as in a web address | Left out | Shown | |
| Names of options that are numbers, such as `1.50` or `1234567` | `1.5`, `1.23457e+06` | As written | |
| A `;` or `//` in a `/* */` comment on the line of a parameter | Its limits are ignored | Used | |
| A comment like `/* note */`, which ends a group | The next group has no name | It is called "Parameters" | |
