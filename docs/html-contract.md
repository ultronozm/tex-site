# HTML contract

The converter writes each top-level `FILE.tex` to `FILE.html`.  The guarantees
below apply after the core converter and its hooks have run.

## Source and anchors

- The document head has `<meta name="tex-site:source" content="FILE.tex">`.
  The content is the source basename, including its extension.
- Section headings and labeled theorem-like blocks keep Pandoc's IDs for
  LaTeX labels.  A labeled display has an anchor for each active LaTeX label.
  If the display has no ID, its first label becomes the display span's ID.
  Other labels get empty spans immediately before the display.  An existing
  display ID is preserved.  Labels in TeX comments do not generate anchors.
- A reference to a locally labeled element uses its label as the fragment.
  For a resolved `\externaldocument` reference, the link points to the
  target document's `.html` with that document's original label as the
  fragment.  The import prefix remains in Pandoc's `data-reference` value.
  Resolved `\eqref` links show the aux number in upright parentheses.
- A restored `thebibliography` entry has ID `ref-KEY` and class `bib-entry`.
  Its label is in a `span.bib-label`.  Citations resolved to these entries
  link the label to the entry and keep any locator inside the brackets.

## Statements, math and proofs

- Theorem-like blocks are `div` elements with their environment in the
  class list.  The converter recognizes its built-in theorem environments,
  environments declared with `\newtheorem` in the source, and names in
  the site's `boxed-environments`.
- A theorem-like div with an ID has `data-tex-kind="ENV"`.  When its
  label has a nonempty aux number, the div also has
  `data-tex-number="NUMBER"` and the numbered Pandoc heading shows that
  number.  Unlabeled headings keep Pandoc's numbering unless
  [`html.numberUnlabeled`](config.md#html) is enabled and the converter
  can infer their counter.  Inferred numbers appear only in the visible
  heading.  `data-tex-number` is reserved for aux numbers.  With
  [area labels](modules.md#area-labels), these are the numbers the sheet
  prints, without the code of its own area.
- Math spans use Pandoc's `math inline` and `math display` classes.
  A labeled display row uses its explicit TeX tag if present, or a tag
  derived from its aux number.  Multiple labels on one row share the
  visible tag.  Missing aux numbers are displayed as `??`.
- The converter prefixes numbered section headings with `§NUMBER.` and
  copies their text to corresponding TOC entries.
- Standard Pandoc proofs use `div.proof`.  The caption has class
  `toggle-proof`, button semantics, and `aria-expanded`.  The remainder
  of the first paragraph is in `span.proof-rest`.  The `folded` class
  controls the visibility of the proof body.

## Modules and assets

Every converted TeX page has one
`<script type="application/json" id="tex-site-config">` in its head.  Its
contents have this shape:

```json
{
  "site": {"id": "my-site"},
  "modules": {"exercises": {"documents": ["FILE.tex"]}}
}
```

The `site` object also has a `title` field when configured.  The `modules`
object contains configured options for modules active on the
current page.  An empty set is represented by `{}`.  A module is eligible
when its manifest exists.  A configured `documents` glob list matches
case-sensitively against the TeX basename.  Modules whose manifest requires
documents need an explicit matching list.  See [Site ID](modules.md#site-id)
for how the site ID is chosen.  The converter resolves
[discussion overrides](modules.md#discussion-overrides) for the page
before emitting the options, omitting the override arrays.

The converter links module CSS and deferred JavaScript at
`tex-site/MODULE/FILE`, relative to the page.  A site build copies the
manifest's `assets` and `files` to these paths.  Only `assets` are linked
in the head.  TeX pages, Org pages, and the index link
to the site root stylesheet as `tex.css`.  TeX pages link `site.assets`
after module assets, in config order, using stylesheet links and deferred
scripts.

When at least one enabled module's manifest sets `"index": true`,
`index.html` also has one `tex-site-config` block in its head.  The block
contains the site ID and options for the enabled modules that opt into the
index.  The index links their CSS and deferred JavaScript at the same
page-relative paths as TeX pages.  The `documents` filter applies to TeX
pages.  TeX source metadata belongs to converted TeX pages.

On pages opted into exercises, labeled divs in the configured
`environments` (default `problem` and `exercise`) get a
`data-progress-ids` attribute.  Its decoded value is a JSON array, normally
`["FILE.tex#label"]`.  Site hooks may supply this attribute before the
module runs.  All IDs in those arrays must be unique within the page.
With configured aliases, changed arrays also carry a
`data-progress-base-count` attribute giving the number of original IDs.
The build uses this count to distinguish preset IDs from appended aliases
when validating carried-forward sheets.
Unlabeled matching environments produce a build warning.  On the index,
links to an opted-in sheet carry `data-sheet-progress` (an array of the
sheet's progress ID arrays) and `data-sheet-problems` (the corresponding
`[anchor, heading]` pairs).  The default index obtains these from the optional
`sheetProgress` and `sheetProblems` fields of the listing entry.  Sheets that
publish feedback context have an alternate `text/plain` link to `STEM.txt`.
With the optional chapter-link filter, the index adds these attributes to
chapter entries and links explicitly marked for exercise counts.
Org notes selected by `exercises.progressPages` get the same link
attributes, exercise assets and configuration with `indexPanel` disabled.
See [Progress on Org pages](modules.md#progress-on-org-pages) for the
`data-exercises-continue` placement.

On TeX pages opted into reference previews, an aux label named `chap` adds
`<meta name="tex-site:chapter" content="NUMBER">` to the head.  The module
uses the note title and the first paragraph after `#title-block-header` to
preview this chapter.  Same-origin note links in a `.used-in` backlink block
can also preview that chapter without a fragment.
An [area label](modules.md#area-labels) supplies the same metadata on a
numbered sheet even without a `chap` label.  Its number includes the code
and a normal space, as in `TEN 3`.

## Index, listing and links

`listing.json` is an array of entries for the buildable TeX and Org notes.

| Field | Value |
| --- | --- |
| `title` | Note title, or the filename if the source has none. |
| `abstract` | TeX abstract or Org description, or `null`. |
| `dateCreated`, `dateModified` | Earliest and latest Git author dates as `YYYY-MM-DD HH:MM:SS`, or empty strings when there is no history. |
| `file` | Source stem.  The HTML page is `<file>.html`. |
| `type` | `"tex"` or `"org"`. |
| `source` | Source filename, including extension. |
| `pdf` | PDF filename for TeX, or `null` for Org. |

The default index puts note links in the Title column of `table#myTable`
and source and PDF links in its Files column.  The note pages themselves
use `div.my-links-container` for source, home (TeX), PDF (TeX) and optional
history links, with class `my-link` on those links.  An Org note has a source
link and may have a history link.  A site-supplied index can use its own markup.

## Build metadata

`tex-site/build.json` records the last completed build, including builds
with note or hook failures.  Only `sourceCommit` is a stable interface in v1.
The rest of the keys are informative.

| Key | Value |
| --- | --- |
| `sourceCommit` | Source checkout's `HEAD` commit ID, when available. |
| `engineVersion` | Release number from `VERSION`. |
| `engineSha256` | Hash of paths and contents in `engine/` and `modules/`. |
| `configSha256` | Hash of the raw configuration bytes. |
| `modules` | Sorted enabled module names from the configuration. |
| `elispSha256` | Hashes by filename for `build.elisp` files. |
| `defaultCssSha256` | Hash of the default stylesheet when copied. |
| `documents` | Sorted buildable TeX and Org source filenames. |
| `inputs` | TeX source filenames mapped to sorted recorded dependency paths. |
| `exerciseContexts` | Generated feedback context filenames carried forward with their sheets. |
| `exerciseAliasesSha256` | Hash of the configured alias TSV, or `null` with aliases disabled. |
| `exerciseAliasRows` | Parsed alias rows when aliases are enabled, for detecting new or edited rows. |
| `chapterBook` | Generated PDF path for the single `chapters.book` option. |
| `chapterBooks` | Generated PDF paths mapped to input hashes and page counts for `chapters.books`. |
| `bookMacrosSha256` | Hash of the named book macros supplied to Org exports. |
| `failedDocuments` | Sorted filenames for note or per-note hook failures. |
