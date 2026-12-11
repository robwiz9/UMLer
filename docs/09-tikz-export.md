# 09 — LaTeX / TikZ export

UMLer serializes every diagram (ER, UML use case / class / object / sequence /
communication / state machine, and circuit) to a **LaTeX `figure` snippet** using
TikZ, in parallel with the Typst/CeTZ exporter.

## Design

The TikZ serializer (`src/export/tikz.ts`) is a sibling of `cetz.ts`. It consumes
the same committed scene, Phase 1 `LayoutSnapshot` and `ExportSettings`, and shares
the language-agnostic pipeline through `src/export/serialize-common.ts`:

- **selection resolution** (`resolveExportSelection`),
- **page fit** (`fitDiagramToPage`, margins, caption reserve),
- **projection** (origin normalisation, page-fit scale, and the model's y-down →
  y-up flip — CeTZ and TikZ are both y-up, so one projector serves both),
- **image references** and **endpoint-marker vocabulary**.

Only the emission syntax differs. The generated snippet uses
`\begin{tikzpicture}[x=1pt, y=1pt]` so coordinates are emitted in points with the
same numeric values as the CeTZ output.

## What the snippet contains

- `\begin{figure}[htbp]` with `\centering` / `\raggedright` / `\raggedleft` from the
  alignment setting, the diagram body, `\caption{…}` and `\label{fig-…}`.
- `\definecolor{<name>}{HTML}{RRGGBB}` for each unique hex colour (legal in the
  body, names are prefixed with the diagram label so several diagrams never clash).
- `\draw` / `\node` for every shape, table compartment, connector and label, with
  endpoint markers drawn as rotated `scope`s (hollow shapes filled white, filled
  shapes filled with the stroke colour).
- `\includegraphics` for image nodes (a placeholder box is drawn when bytes are
  missing), `\textsubscript`/`\textsuperscript` for circuit sub/superscript labels.
- Reference points render visually (dashed/solid/double circle + `1.<index>`) and
  emit `\label{…}` so `\ref{…}` in body text resolves.
- Every label that the editor plates gets a filled plate in the export too: edge
  labels, measurement-arrow labels and the free pseudostate captions (`initial`,
  `final`), including the canvas-colour fallback when the theme fill is
  transparent.
- Stereotype guillemets use `\UseTextSymbol{T1}{\guillemotleft}` (and the right
  form), which renders real « » and still compiles on an OT1 document. Characters
  that OT1 mis-typesets or rejects — `<`, `>`, `|`, `Ω`, `≤`, `≥`, `µ`, `×`, `→`
  and similar — are emitted through `\ensuremath{…}`, so a guard like
  `total > 0` renders correctly even without `[T1]{fontenc}`.
- Image nodes become `\includegraphics` for PNG/JPEG/PDF/EPS. SVG (and other
  formats pdfLaTeX cannot embed) is drawn as a labelled placeholder and reported
  as a warning; convert it to PNG or PDF to embed it.

## What the snippet deliberately omits

The snippet is **preamble-free**. `\usepackage` may only appear before
`\begin{document}`, and LaTeX loads each package idempotently, so the host document
owns the one-time preamble:

```latex
\usepackage{tikz}
\usepackage{xcolor}
\usepackage{graphicx}
\usepackage[T1]{fontenc}
\usepackage{lmodern}
```

`T1` + `lmodern` give Latin Modern (the diagram font) at arbitrary sizes, so the
glyphs match the editor. Then include the file where the figure should appear:

```latex
\input{fig-orders.tex}
```

The export panel shows this preamble, with a copy button, in both **Export .tex File** and
**View Source Code** modes.

The snippet itself depends only on `tikz`, `xcolor` and `graphicx`: it measures
itself with core LaTeX and scales the finished picture to the size the export
panel produced (the same size the live preview shows), clamped to the paper and
to the text block for narrow (two-column) documents. No `adjustbox` (or any other
package) is required. The picture is centred on the **page**, not on the text
block, so it lines up with its caption even in a class whose text block is not
centred on the paper.

Two things keep text inside its cells regardless of the font package:

- the picture is emitted at **natural** size and scaled as vector graphics, so
  LaTeX's optically sized faces (lmr8 at 7.7pt is wider per em than lmr10) cannot
  change the text-to-box ratio;
- every boxed text is passed through `\umlerfit{<width>}{<text>}`, which measures
  it with TeX and scales it down only when it would exceed the space the layout
  reserved. This covers Latin Modern, OT1 Computer Modern (~4% wider) and any
  other font package.

The export panel's syntax guides switch with the selected language: the preamble
above, the `\input` command, and `\ref{fig-…}` (instead of Typst's `@fig-…`) are all
shown for LaTeX.

## Scope and limits

- **Preview and PDF/PNG/SVG export stay Typst.** The live preview renders the Typst
  output regardless of the selected code language; the LaTeX option only changes
  the copied/downloaded source.
- Reference points are visual + `\label` only; no `hyperref` click-through
  (`\hypertarget`/`\hyperlink`) is emitted.
- The language selection is persisted per scene, and **Ctrl+S automatic export
  writes both languages** when a `.typ` and a `.tex` target have been picked.
