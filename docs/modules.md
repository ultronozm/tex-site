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

Exercises add completion toggles, an autosaving solution editor with a live
Markdown and TeX preview, and sheet and index counts.  The editor shows the
earlier statement when it has changed since the solution was written.  The
index also offers **Continue**, JSON backup and import, Markdown export, and
recovery of solutions whose exercises no longer appear in the collection.

```json
{
  "site": {"id": "my-exercises", "title": "My exercises"},
  "modules": {
    "exercises": {"documents": ["*"]}
  }
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `documents` | Required | Nonempty list of TeX basename globs.  Use `["*"]` for all sheets or `["sample.tex"]` for one sheet. |
| `environments` | `["problem", "exercise"]` | TeX environments to track.  Give each exercise a stable LaTeX label. |
| `hints` | `true` | Add a hint disclosure to each problem referenced by a description-list item in `\section*{Hints}`.  Use `\item[\ref{LABEL}]` for the item term.  Accepts `true`, `false`, or an exclusion object. |
| `readingCards` | `true` | Offer a one-at-a-time view that groups each exercise with the preceding exposition.  Accepts `true`, `false`, or an exclusion object. |
| `indexPanel` | `true` | Generate **Your progress…** on the index, including backup, feedback settings, and sync controls as applicable.  Index links still show counts when the panel is disabled. |
| `sync.endpoint` | Unset | URL of the site's independently deployed sync Worker. |
| `feedback.providers` | `[]` | Enable feedback and copy-prompt controls using `"anthropic"`, `"openai"`, or both.  The first is the default for a new reader. |
| `feedback.models` | `claude-sonnet-5-5`, `gpt-6.2-sol` | Override the default model ID for each enabled provider, using the provider name as the key.  Readers can choose their own model in the index settings. |
| `feedback.preamble` | Uses `site.title` | Opening text for the prompt.  The site ID is used when the title is absent. |
| `feedback.instruction` | Brief solution review | Instructions after the reader's solution.  The client appends its math delimiter instruction. |

Use `{"exclude": ["*--overview__workbook.tex"]}` for `readingCards` or
`hints` to turn off that feature for matching TeX basenames.  The globs are
case-sensitive and use the same syntax as `documents`.  Sheets with reading
cards disabled still record the current exercise from the URL fragment for
the index's **Continue** link.

### Reader storage and backups

**Never change `site.id` once readers have saved progress.**  Keep the origin,
site path, and the original ordered IDs when migrating an existing workbook.
By default, an ID is `FILE.tex#label`.  A site hook can preset
`data-progress-ids`.  When reading solutions, the first nonempty value wins.
Edits write to the first ID and clear aliases.  Unmarking clears the
completion for every ID in the array.

Progress stays in the browser by default.  Under the `SITE-ID:` prefix,
local storage holds marks, solutions, saved statement excerpts, feedback,
the require-solution setting, and timestamps for edits and deletions.  A
timestamp key is `SITE-ID:sync-timestamp:` followed by the full progress key.
Statement excerpts are capped at 4,096 UTF-8 bytes.  Longer statements also
store a hash of the full statement.  The reading mode, last visit, and
selected card stay on the device.  Session storage can restore the position
within a card on reload.  Opening a sheet records the last visit and restores
the selected card.  When a reader has a sync code, sync starts automatically
on page load.

JSON backups contain marks, solutions, snapshots, feedback, and any local
history of records replaced by sync.  Import adds marks and restores the
first available solution and feedback per exercise, plus orphan records and
replacement history.  The original workbook client exports replacement
history and leaves its existing history in place during import.  Markdown
and JSON exports contain readable solution text.  Scripts on the same
origin can access browser storage.

### Sync setup

With sync enabled and a reader connected, the browser sends encrypted
snapshots to the site's own Worker.  Snapshots contain marks, solutions,
statement excerpts, feedback, and the require-solution setting.  The sync
code, reading position, provider keys, and history of replaced records stay
on-device.  The Worker receives an opaque identifier, ciphertext, and HTTP
request metadata.  Anyone with the six-word code can read or change the
corresponding progress.

Deploy [the Worker template](../modules/exercises/worker-template/README.md)
yourself and set `sync.endpoint` to its URL.  A build publishes the browser
client and licensed word list under `tex-site/exercises/`.  For an existing
Worker, keep its URL, allowed origin, KV binding, and namespace.  The
client uses the existing `/v1/` wire format and the literal
`grh-sync-id:` and `grh-sync-key` cryptographic domain separators.  KV is
eventually consistent.  It expires records after about one year of
inactivity, and each encrypted snapshot is limited to 256 KiB.

### Feedback setup

With one or more providers enabled, the build publishes a public companion
`STEM.txt` for each opted-in sheet with labeled exercises.  This file
contains comment-stripped TeX, notation definitions, and markers identifying
where each exercise ends.  Reserve that output filename for the build.

Copying a prompt is a local action.  When the reader requests individual or
batch feedback, the browser sends the relevant sheet text, linked statements,
and solution directly to the chosen AI provider with the reader's own API
key.  Replies are saved with the solution hash, model, and date.  API keys
stay in session storage unless the reader chooses **Remember on this
device**.  They are excluded from backups and synced snapshots.  Supply
only public prompt text and model IDs in site configuration.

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

## Stable tags

Enable permanent citations with `"modules": {"stable-tags": {}}`.  Run
`tex-site tags assign` to create `tags.tsv`, review the diff, and commit it
with the notes.  A reader citing `tag/2222.html` can keep that URL when
chapters or statements are renumbered.  Live pages redirect to the current
sheet or fragment.  Retired pages keep their URL and show the reason and
replacement when supplied.  The list at `tags.html` has an anchor for every
tag, including retired ones.  The module uses no browser storage.

The registry has two to four tab-separated fields.  They are the tag, sheet
ID, optional LaTeX label, and optional retirement status.  An empty label
identifies the whole sheet.  Use the filename stem as the sheet ID, or the
timestamp for a Denote filename starting with `YYYYMMDDTHHMMSS--`.  A Denote
sheet can change its slug while keeping its sheet ID.  Blank lines and lines
starting with `#` are ignored.

```text
2222	introduction
2223	introduction	sec:rings
2224	introduction	ex:first	retired -> 2225; replaced by the revised exercise
2225	introduction	ex:revised
```

- **Allocate.**  `tex-site tags assign` appends tags in order, preserving the
  existing bytes.  Each tag uses four characters from `2–9` and `A–Z`
  with `I` and `O` omitted.  Assignment includes each selected sheet,
  numbered `\section` with a label, and labeled statement in a configured
  environment.  Put the literal `\label{...}` immediately after the section
  title or environment opening and its optional argument.  The chapter
  badge goes in the page title.  Use `\title` and `\maketitle` for tagged
  chapters.  Front matter comes first, then collection order, then unlisted
  sheets by filename.
- **Retire.**  Keep the original row in place and add `retired` or
  `retired -> TAG` in the fourth field, optionally followed by
  `; explanation`.  Commit the retirement with the removal of its target.
  The replacement must exist and replacement chains must be acyclic.
  Reusing a retired label for new content requires a fresh tag.
- **Check.**  `tex-site tags check --since REV` compares with a Git source
  revision.  Author commands also check against `HEAD` when it exists.
  Checks reject deleted, reordered, reassigned or duplicate tags, changes
  to an existing retirement, ambiguous live targets, and vanished live
  labels.  Missing allocations are warnings.  Use `tags check --strict`
  to require complete coverage of the allocation scope.
- **Publish.**  A build also validates against the previous snapshot's
  source and the requested `--since` revision.  With neither available,
  it checks the first parent of `HEAD` when one exists.  It rebuilds sheets with
  changed registry annotations and publishes all registered tags before
  `build.after`.  To regenerate the tag pages in an already-built checkout,
  run `tex-site tags render`.  The renderer reads the compiled aux numbers
  and checks that every live link has a destination and badge in the HTML.
  Reserve `tags.html` and `tag/TAG.html` for its output.  Builds, renders,
  checks, and previews leave allocation to the author.

| Option | Default | Meaning |
| --- | --- | --- |
| `registry` | `tags.tsv` | Site-relative TSV source. |
| `assignDocuments` | `["*"]`, or `[]` when either collection selector is set | TeX basename globs eligible for new tags. |
| `assignParts` | `[]` | Also allocate in matching level-one Org headings.  Uses the chapters collection index, or `index.org`. |
| `assignChapters` | `[]` | Also allocate in chapters with these exact collection numbers or names, such as `["S1","S2"]`. |
| `environments` | `["problem","exercise","theorem","proposition","lemma","definition"]` | Statement environments to allocate and describe. |
| `frontMatter` | `[]` | Basename globs for introductory sheets.  These sort first and use their chapter name directly.  The aux label `chap` supplies the chapter name or number, with the collection number or filename stem as a fallback. |
| `introductionFile` | Built-in citation instructions | Trusted site-relative HTML fragment between the list heading and table. |
| `listAssets` | `[]` | Site-relative CSS and JavaScript for `tags.html`, in order. |
| `stylesheet` | Unset | Additional site-relative stylesheet linked last on the list and tag pages.  Both also link to `tex.css`. |
| `restorationCommits` | `[]` | Full Git hashes of audited corrections of erroneous retirements.  A historical comparison spanning a listed commit permits only the exact retired/live row pairs in its first-parent diff that Git still attributes to that commit.  Later retirements remain binding. |

Allocation matches the union of `assignDocuments`, `assignParts`, and `assignChapters`.
Changing that selection leaves all existing registry bindings in force.
With exercises enabled on a sheet, a tagged exercise gets
`[TAG, "FILE.tex#label"]` in that order.  When any retired row already owns
that sheet and label, the new live tag gets `[TAG]`.  Untagged exercises use
`["FILE.tex#label"]`.  A site hook that explicitly presets the attribute
keeps precedence.

## Writing a module

Put a manifest and its assets in `modules/<name>/` in the engine repository.

| Manifest field | Type | Meaning |
| --- | --- | --- |
| `name` | String | Module name, matching its directory and key in the site's `modules` object |
| `description` | String | Short description |
| `assets` | Array of strings | CSS and JavaScript filenames to copy and inject, relative to the module directory |
| `files` | Optional array of strings | Additional files to copy at the same relative paths, such as dynamic imports and data files |
| `elisp` | Optional string | Emacs Lisp filename relative to the module directory |
| `requiresDocuments` | Optional boolean | With `true`, require a `documents` list and activate only on matching pages |
| `index` | Optional boolean | With `true`, inject the enabled module's assets and options into `index.html`. |
| `options` | Optional object | Module-specific keys accepted by the CLI, with types `"string"`, `"strings"` (an array of strings), `"boolean"`, or a nested options object.  Browser modules get `documents` automatically. |

The CLI and converter discover modules from these manifests.  The build copies enabled assets to
`tex-site/<name>/`.  The converter injects their relative URLs and one JSON
block containing the site ID, configured title, and options for the modules active on that page.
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
