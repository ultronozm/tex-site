# Modules

Enable modules by name in your repository's `config.json`.  Browser modules
accept `documents`, a list of case-sensitive globs against TeX basenames.

## Site ID

`site.id` sets the browser storage namespace.  Set a stable ID that's
unique to your site on its origin.  All GitHub Pages project sites of an
owner share that origin's browser storage.  Exercises require an explicit,
nonempty `site.id`.

If `site.id` is absent or empty, tex-site tries the repository name from
`site.githubRepository`, an ASCII lowercase hyphenated slug of
`site.title`, and finally `tex-site`.  A derived ID can change when you
rename the repository or change its title.

## Exercises

Exercises add a completion toggle, a notes editor with live preview, and a
page-level count and progress panel.  Choose **Save note** to save an edit.  Saving
an empty note deletes it.  The preview supports paragraphs, emphasis, strong
emphasis, inline and fenced code, single-level lists, and inline TeX delimited
by `$...$` or `\(...\)`.  The page's MathJax 3 typesets formulas when available.
The editor displays a notice if the exercise statement has changed since the
saved note.

```json
{
  "site": {"id": "my-exercises"},
  "modules": {
    "exercises": {
      "documents": ["sample.tex"],
      "environments": ["exercise", "problem"]
    }
  }
}
```

- `documents` is a required, nonempty list of document globs.  Use `["*"]` to opt
  all documents in.
- `environments` lists the TeX environments to treat as exercises.  Label
  each exercise to give it a stable progress ID such as `parity.tex#ex:sum`.

Progress is local to the browser profile and origin.  Toggles and note edits
use the first ID in `data-progress-ids` for new writes, with later IDs serving
as aliases for existing progress.  A new completion uses `${site.id}:done:${id}` with value
`"1"`.  Notes are raw text under `${site.id}:solution:${id}`.  The accompanying
`${site.id}:statement:${id}` record stores JSON with `title`, `number`, `tag`,
and `statement`.  New snapshots leave `tag` empty.  For statements over 4,096
UTF-8 bytes the record stores an excerpt and an `overflowHash` of the full,
whitespace-normalized statement.

The progress panel exports this site's completion, notes, and associated
snapshots as a local JSON file.  Import validates the file, adds completed IDs,
and replaces notes and their snapshots for IDs present in the file.  Other
records are kept.  **Clear this page** asks for confirmation, then removes all
saved records for the exercises on that page, including aliases.

The module works offline and keeps notes in the browser.  The page's MathJax
may load its usual font assets.  Browser storage can be read by scripts on the
same origin.  Exports contain the reader's notes and statement excerpts, so
anyone with a copy can read them.  Exercise controls are hidden if
`localStorage` is unavailable and when printing.

### Keep existing reader data

On the same origin, keep `site.id` equal to the existing storage
namespace and keep the old exercise IDs.  If an ID changes, preserve
the old one as an alias in `data-progress-ids`.  When moving to a new
origin or storage namespace, readers can export their progress and notes
before the move and import the JSON afterwards.

## Reference previews

Hover over a reference or focus it with the keyboard to preview a linked
statement, equation, section heading and first paragraph, bibliography entry,
or footnote.  Press Escape to dismiss the preview.  For math previews, MathJax
uses the current page's TeX macros.

```json
{
  "modules": {
    "reference-previews": {}
  }
}
```

Cross-page previews fetch same-origin HTML pages
when a reader hovers over or focuses a link to a fragment.  A server may log
these requests in the same way it logs visits.  The browser caches fetched HTML
in memory and, when available, in `sessionStorage` under
`${site.id}:reference-page:${url}`.  Session storage is scoped to the origin and
tab session.  The module sends no data to an external preview service.

## Comments

A closed **Discussion** disclosure identifies GitHub Discussions and
giscus.app.  Opening it loads the giscus widget.  Set up giscus for a repository
with Discussions enabled and copy its repository and category names and IDs
into the module configuration.

```json
{
  "modules": {
    "comments": {
      "repo": "owner/repository",
      "repoId": "REPOSITORY_ID",
      "category": "General",
      "categoryId": "CATEGORY_ID",
      "mapping": "pathname",
      "theme": "preferred_color_scheme",
      "lang": "en"
    }
  }
}
```

All options are strings.  `repo`, `repoId`, `category`, and `categoryId` are
required.  `mapping` defaults to `pathname` and also accepts `url`, `title`, and
`og:title`.  `theme` defaults to `preferred_color_scheme` and `lang` to `en`.

The module has no browser storage of its own.  Opening the disclosure contacts
giscus.app, which receives the page information needed to look up its
discussion and handles sign-in.  Comments are stored in the repository's
GitHub Discussions.  Leave the deprecated `site.commentsScript` empty when using
this module so the page has one discussion widget and loads it on demand.

## Chapters

The chapters module numbers TeX notes in the order they appear in your Org
index.  Enable it with `"modules": {"chapters": {}}` in `config.json`.
A list item counts when its first link points to `STEM.html` with an Org
`file:` link, and `STEM.tex` is a tracked, top-level note allowed by `exclude`.
The index can use nested lists and include other Org files with
`#+INCLUDE: "file.org"`.  Level-one headings mark parts.

```org
#+TITLE: A collection of notes

* Main

- [[file:introduction.html][1. Introduction]]
- [[file:examples.html][2. Examples]]

* Appendix

- [[file:details.html][A1. Further details]]
```

Labels such as `A1. Further details` keep their names and leave the numeric
sequence unchanged.  For other entries, tex-site adds or replaces the label's
leading number.  A link without a label uses the note's stem as its title.
Each note and each named chapter number can appear only once.

Run `tex-site chapters update` after changing the order or adding notes.
It updates each label in the file that contains the link and writes
`chapters.tex`.  Commit those changes so the LaTeX files compile offline with
the same numbers.  Run `tex-site chapters check` to detect stale labels or
output.  Preview runs the update in your working tree, and the site build
checks for stale files before planning.

In each note, load the generated table and use the chapter number in the
section numbering.

```latex
\newcounter{chap}\input{chapters}\chapnumber{\jobname}
\renewcommand{\thesection}{\thechap.\arabic{section}}
```

The table also accepts a Denote timestamp at the start of the filename, for
example `\chapnumber{20261125T001000}` for
`20261125T001000--introduction.tex`.  See the
[configuration reference](config.md#modules) for custom index and output paths.

## Writing a module

Put a manifest and its assets in `modules/<name>/` in the engine repository.

| Manifest field | Type | Meaning |
| --- | --- | --- |
| `name` | String | Module name, matching its directory and key in the site's `modules` object |
| `description` | String | Short description |
| `assets` | Array of strings | CSS and JavaScript filenames relative to the module directory |
| `elisp` | Optional string | Emacs Lisp filename relative to the module directory |
| `requiresDocuments` | Optional boolean | With `true`, require a `documents` list and activate only on matching pages |
| `index` | Optional boolean | With `true`, inject the enabled module's assets and options into `index.html`. |
| `options` | Optional object | Module-specific keys accepted by the CLI, with types `"string"` or `"strings"` (an array of strings).  Browser modules get `documents` automatically. |

The CLI and converter discover modules from these manifests.  The build copies enabled assets to
`tex-site/<name>/`.  The converter injects their relative URLs and one JSON
block containing the site ID and options for the modules active on that page.
After the index export, the converter injects the page-relative URLs and
configuration for enabled modules whose manifests set `"index": true`.  The
`documents` globs govern TeX pages.

```html
<script type="application/json" id="tex-site-config">
{"site":{"id":"example"},"modules":{"reference-previews":{}}}
</script>
```

Parse the block's `textContent` as JSON when the DOM is ready.  Read the
document's TeX filename from `<meta name="tex-site:source">` if needed.
Theorem-like boxes with labels use `div.<env>[id]` with `data-tex-kind` and,
when known, `data-tex-number`.

A module with an `elisp` file can register a function on
`tex2html-postprocess-html-functions`.  The hook runs in the HTML buffer and
passes the aux filename to each function.  Use the hook to annotate content
before the browser assets run.  Site Elisp hooks run before module hooks and
can preset attributes.  For example, the exercises hook preserves an existing
`data-progress-ids` value and otherwise supplies a default based on the source
filename and label.  See the [public Elisp API](extending.md).
