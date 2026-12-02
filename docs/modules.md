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
| `indexLinks` | `"all"` | Annotate every index link to an opted-in sheet.  Set `"chapters"` to show counts on chapter entries only, with the explicit link opt-in described below. |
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

With `"indexLinks": "chapters"`, a list item's first link can show a count
when it points to an opted-in TeX note without a fragment or query.  If
[chapters](#chapters) is enabled, the note must also belong to its collection,
including chapters from Org includes or a configured chapter index.  The
generated table used when there is no site index has no chapter entries.
To show a count on an individual link outside the chapter list, give it the
`tex-site-exercises-index-link` class.  In Org, put
`#+ATTR_HTML: :class tex-site-exercises-index-link` before a paragraph whose
first link is the one you want to annotate.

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
statement, equation, section, chapter, bibliography entry, or footnote.
Press Escape to dismiss the preview.  Section previews include the heading and
first paragraph.  Chapter previews use a note's first paragraph and the
context `Chapter N, Title`.  To supply the chapter number, use
`\label{chap}` on the note's LaTeX chapter counter, for example
`\refstepcounter{chap}\label{chap}` after `\maketitle` for a custom `chap`
counter.  Links to `#chap` and
unfragmented links in a `.used-in` backlink block open chapter previews.
Cross-page previews use the destination's chapter context when available and
render math with the destination's TeX macros from the converter.

```json
{
  "modules": {
    "reference-previews": {}
  }
}
```

Cross-page previews fetch same-origin HTML when a reader hovers over or focuses
a reference or backlink.  A server may log these requests in the same way it
logs visits.  The browser caches fetched HTML
in memory and, when available, in `sessionStorage` under
`${site.id}:reference-page:${url}`.  Session storage is scoped to the origin and
tab session.  The module refreshes older cache entries once to pick up current
chapter metadata.  Links in a preview can lead to external sites when clicked.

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
      "transport": "iframe",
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
The optional giscus settings are `strict` (`"0"` by default), `reactionsEnabled`
(`"1"`), `emitMetadata` (`"0"`), and `inputPosition` (`"bottom"` or `"top"`).

`transport` defaults to `"script"`, which loads giscus's client script.
`"iframe"` loads the widget directly in a frame.  With the pathname mapping,
the term is the URL pathname with its leading slash and final file extension
removed, for example `notes/sheet` for `/notes/sheet.html` and `index` for `/`.
For iframe transport on a site with a Content Security Policy, allow
`https://giscus.app` in `frame-src`.  Remove `site.commentsScript` when switching
to the module.

Opening **Discussion** contacts giscus.app.  Giscus receives the configured
repository and category, the mapping term, the page URL and backlink, widget
settings, any saved giscus sign-in session, and request metadata such as the
reader's IP address and browser headers.
In iframe mode, the page URL excludes the fragment and the OAuth callback
parameter.  Other query parameters are included.  The script transport can
also send page metadata such as the description.  When GitHub sign-in returns
to the iframe transport, the module stores the token as `giscus-session` in
local storage for the site origin, removes the callback parameter, and opens
**Discussion** again.  A sign-out or rejected session clears that key.

Giscus looks up threads through GitHub Discussions.  Signing in authorizes the
giscus GitHub app to post on the reader's behalf.  Comments and reactions are
stored in the configured repository's Discussions.  If a thread is missing,
the first comment or reaction can create it.  [Giscus documentation](https://github.com/giscus/giscus#how-it-works)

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
