// What text() has to work with: the same fonts that desktop OpenSCAD ships. The system's own
// are out of reach. Others can be loaded from the project with `use <font.ttf>`.

export const FONT_FILES = ['Sans', 'Serif', 'Mono'].flatMap((family) =>
  ['Regular', 'Bold', 'Italic', 'BoldItalic'].map((style) => `Liberation${family}-${style}.ttf`),
);
