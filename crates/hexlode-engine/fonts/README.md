# Bundled font

`Poppins-Regular.ttf` is Poppins Regular 4.004 by the Indian Type Foundry, unmodified
(SHA-256 `707fdc5c8bab57a90061c6a8ed7b70d5ffb82fc810e994e79f90bace890c255a`). It is licensed under
the SIL Open Font License 1.1; the licence and copyright notice are in `OFL.txt`.

The native engine draws Text watermark and Contact sheet labels with it, because a native build
has no system fonts to rely on. The browser draws text with the system font through a canvas, so
glyph shapes and widths differ between the engines; layout, size, position and opacity follow the
same rules. The serif and monospace choices of Text watermark also use this font natively, and bold
is drawn by widening the regular strokes.
