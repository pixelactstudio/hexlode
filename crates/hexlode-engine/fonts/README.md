# Bundled fonts

The native engine draws Text watermark and Contact sheet labels with these fonts, because a native
build has no system fonts to rely on. All are unmodified static Regular TrueType files under the
SIL Open Font License 1.1.

| File                       | Font and version                          | Source                                             | Licence        |
| -------------------------- | ----------------------------------------- | -------------------------------------------------- | -------------- |
| `Poppins-Regular.ttf`      | Poppins 4.004, by the Indian Type Foundry | <https://github.com/itfoundry/Poppins>             | `OFL.txt`      |
| `NotoSans-Regular.ttf`     | Noto Sans 2.015, unhinted                 | <https://github.com/notofonts/notofonts.github.io> | `OFL-Noto.txt` |
| `NotoSerif-Regular.ttf`    | Noto Serif 2.015, unhinted                | <https://github.com/notofonts/notofonts.github.io> | `OFL-Noto.txt` |
| `NotoSansMono-Regular.ttf` | Noto Sans Mono 2.015, unhinted            | <https://github.com/notofonts/notofonts.github.io> | `OFL-Noto.txt` |

The Noto files come from `fonts/<family>/unhinted/ttf/` of that repository at commit
`927c66893c0e66891357875a401c6191729a8883`.

SHA-256:

```
707fdc5c8bab57a90061c6a8ed7b70d5ffb82fc810e994e79f90bace890c255a  Poppins-Regular.ttf
f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8  NotoSans-Regular.ttf
a15cfbbc1539d707115111d672d590a3d70d4f74b4c0a315956da20ae19a14e1  NotoSerif-Regular.ttf
b08581eed23b186c88738cebd46f40773650fbf8abc985d439a1642b6886af20  NotoSansMono-Regular.ttf
```

## Which font draws what

| Choice        | Font           | For the characters it lacks |
| ------------- | -------------- | --------------------------- |
| `sans-serif`  | Poppins        | Noto Sans                   |
| `serif`       | Noto Serif     | Noto Sans                   |
| `monospace`   | Noto Sans Mono | Noto Sans                   |
| Contact sheet | Poppins        | Noto Sans                   |

A word one font can draw whole is drawn in that font. Bold is drawn by widening the regular
strokes. The browser draws text with the system fonts through a canvas, so glyph shapes and widths
differ between the engines; layout, size, position and opacity follow the same rules.

The renderer places glyphs one after another, from left to right. It therefore draws no script that
needs shaping or right-to-left layout, such as Arabic, Hebrew, Devanagari or Thai, even where a
font holds its glyphs, and no character none of these fonts holds, such as Chinese characters or
emoji. Text watermark refuses such text, and Contact sheet shows `?` in place of each such
character and warns.
