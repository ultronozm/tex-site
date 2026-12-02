# HTML contract

The converter writes each top-level `FILE.tex` to `FILE.html`. The guarantees
below apply after the core converter and its hooks have run.

## Source and anchors

- The document head has `<meta name="tex-site:source" content="FILE.tex">`.
  The content is the source basename, including its extension.
- Section headings and labeled theorem-like blocks keep Pandoc's IDs for
  LaTeX labels. A labeled display has an anchor for each active LaTeX label.
  If the display has no ID, its first label becomes the display span's ID.
  Other labels get empty spans immediately before the display. An existing
  display ID is preserved. Labels in TeX comments do not generate anchors.
- A reference to a locally labeled element uses its label as the fragment.
  For a resolved `\externaldocument` reference, the link points to the
  target document's `.html` with that document's original label as the
  fragment. The import prefix remains in Pandoc's `data-reference` value.
  Resolved `\eqref` links show the aux number in upright parentheses.
- A restored `thebibliography` entry has ID `ref-KEY` and class `bib-entry`.
  Its label is in a `span.bib-label`. Citations resolved to these entries
  link the label to the entry and keep any locator inside the brackets.

## Statements, math and proofs

- Theorem-like blocks are `div` elements with their environment in the
  class list. The converter recognizes its built-in theorem environments,
  environments declared with `\newtheorem` in the source, and names in
  the site's `boxed-environments`.
- A theorem-like div with an ID has `data-tex-kind="ENV"`. When its
  label has a nonempty aux number, the div also has
  `data-tex-number="NUMBER"` and the numbered Pandoc heading shows that
  number. Unlabeled headings keep Pandoc's numbering.
- Math spans use Pandoc's `math inline` and `math display` classes.
  A labeled display row uses its explicit TeX tag if present, or a tag
  derived from its aux number. Multiple labels on one row share the
  visible tag. Missing aux numbers are displayed as `??`.
- The converter prefixes numbered section headings with `§NUMBER.` and
  copies their text to corresponding TOC entries.
- Standard Pandoc proofs use `div.proof`. The caption has class
  `toggle-proof`, button semantics, and `aria-expanded`. The remainder
  of the first paragraph is in `span.proof-rest`. The `folded` class
  controls the visibility of the proof body.

## Modules and assets

Every converted TeX page has one
`<script type="application/json" id="tex-site-config">` in its head. Its
contents have this shape:

```json
{
  "site": {"id": "my-site"},
  "modules": {"exercises": {"documents": ["FILE.tex"]}}
}
```

The `modules` object contains configured options for modules active on the
current page. An empty set is represented by `{}`. A module is eligible
when its manifest exists. A configured `documents` glob list matches
case-sensitively against the TeX basename. Modules whose manifest requires
documents need an explicit matching list. The site ID comes from `site.id`,
the repository name in `site.githubRepository`, an ASCII lowercase
hyphenated slug of `site.title`, or `tex-site`, in that order.

The converter links module CSS and deferred JavaScript at
`tex-site/MODULE/FILE`, relative to the page. A site build copies the
manifest's assets to these paths. TeX pages, Org pages, and the index link
to the site root stylesheet as `tex.css`. The module config block and TeX
source metadata belong to converted TeX pages.

On pages opted into exercises, labeled divs in the configured
`environments` (default `problem` and `exercise`) get a
`data-progress-ids` attribute. Its decoded value is a JSON array, normally
`["FILE.tex#label"]`. Site hooks may supply this attribute before the
module runs. All IDs in those arrays must be unique within the page.
Unlabeled matching environments produce a build warning.
