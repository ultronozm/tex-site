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
| `importFrom` | `[]` | Other site IDs on this origin whose [reader data](#merging-reader-data) to merge when it changes. |
| `progressPages` | `[]` | Case-sensitive Org basename globs for [progress pages](#progress-on-org-pages). |
| `aliases` | Unset | Site-relative TSV file of old progress IDs to read for moved exercises. |
| `reviewLabels` | `[]` | Case-sensitive globs for review exercise labels, such as `["pr:back-*"]`.  Review exercises are excluded from ordinary completion counts. |
| `reviewName` | `"review problems"` | Name of the review tier in the sheet header and accessible counts, such as `"Looking back"`. |
| `hints` | `true` | Add a hint disclosure to each problem referenced by a description-list item in `\section*{Hints}`.  Use `\item[\ref{LABEL}]` for the item term.  Accepts `true`, `false`, or an exclusion object. |
| `readingCards` | `true` | Offer a one-at-a-time view that groups each exercise with the preceding exposition.  Accepts `true`, `false`, or an exclusion object. |
| `indexPanel` | `true` | Generate **Your progress…** on the index, including backup, feedback settings, and sync controls as applicable.  Index links still show counts when the panel is disabled. |
| `indexLinks` | `"all"` | Annotate every index link to an opted-in sheet.  Set `"chapters"` to show counts on chapter entries only, with the explicit link opt-in described below. |
| `sync.endpoint` | Unset | URL of the site's independently deployed sync Worker. |
| `shared` | Unset | Add a closed [Shared solutions](#shared-solutions) discussion to each labeled exercise. |
| `tutor` | Unset | Enable [Tutor](#tutor) with `true` or with an object containing an optional `instruction` string. |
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

Use `reviewLabels` for a later tier of exercises, such as problems in a
chapter's “Looking back” section.  The globs match the full HTML element ID
with the same syntax as `documents`.  Review exercises keep their progress IDs,
completion toggles, solution editors, and feedback.  They also remain in
**Continue**, solution exports, backups, and sync.

After all ordinary exercises are done, the index count shows an outlined gold
star while review problems remain, and a filled gold star when every problem is
done.  The
sheet header and the accessible name of the count include a review subtotal
once the reader marks a review problem or finishes the ordinary exercises.  Set `reviewName` to name the tier, for example `"Looking back"`.

The sheet HTML marks those exercises with `data-progress-review`.  The index
publishes a `tex-site:review-problems` meta tag whose content is a JSON array
of `[label, progress IDs]` pairs.  Both `data-sheet-progress` and
`data-sheet-problems` still list all exercises in the same order.  Flowcharts
using `data-flowchart-progress` exclude review IDs known to the page.  A
custom chart that supplies problems from other pages can also set
`data-flowchart-review` to a JSON array of zero-based review positions in its
progress array.

### Progress on Org pages

For a landing page with separate guides, set these options in
`modules.exercises` alongside `documents`.

```json
{
  "progressPages": ["first.org", "second.org"],
  "indexLinks": "chapters"
}
```

Keep these Org files among the tracked top-level notes.  The build exports
them again when the sheets change.  They use the
same link selection and review counts as the index, without its settings
panel.  Put this line where **Continue** should appear in each guide.

```org
#+HTML: <p data-exercises-continue="links" hidden></p>

- [[file:limits.html][TEN 1. Limits]]
- [[file:products.html][TEN 2. Products]]
```

The selection is the set of annotated sheet links on that page.  To cover
every exercise sheet even when the landing page lists only the guides,
put this line in `index.org`.  The index embeds destinations from
`listing.json` so exports and orphan detection also cover the full site.

```org
#+HTML: <p data-exercises-continue="all" hidden></p>
```

Use one placement per page.  Both forms compare the last visit within the
selection with the latest saved mark, solution, feedback or sharing record
by sync timestamp.  A newer edit takes precedence.  Aliases and review
problems count, and deleted records are skipped.  Older visits without a
timestamp still work when there is no dated edit.  With no matching visit
or edit the paragraph stays hidden.  An index without a placement keeps the
automatic last-visit link below the title when the progress panel is enabled.

### Links on numbered statements

Set `data-item-links` on a numbered theorem, definition, or exercise that
has a copy-reference tool.  The attribute contains a JSON object with a
tool `label` and an ordered array of `links`.  A site can add the attribute
from a [`build.final` hook](config.md#shell-hooks).  HTML-escape the JSON when
writing it into the attribute.

```html
data-item-links='{"label":"Source","links":[{"text":"sum_even","href":"source.html#sum_even"},{"text":"sum_even_general","href":"source.html#sum_even_general","mark":"≈","markHref":"#source-remark","markLabel":"How the source statement differs"}]}'
```

With one entry, the tool is a link whose visible text is `label` and whose
title and accessible name are `label: text`.  With several entries, the tool
opens a popover with one declaration link per row.  Declaration links open in
a new tab.  Supply `mark`, `markHref`, and `markLabel` together to add a small
link after the declaration link.  The mark opens in the current tab and uses
`markLabel` as its accessible name.

Set `"afterDone": true` to show the tool only on an exercise marked done.
The tool updates as the reader's progress changes, including in one-at-a-time
mode.  The toolbar includes entries from additional LaTeX labels attached to
anchors in the heading.  If any of those labels sets `afterDone`, the combined
tool follows the same completion rule.

### Shared solutions

Enable Discussions in the workbook repository, install the giscus GitHub
app and create an announcement category named **Solutions**.  Copy the
repository and category IDs from giscus.  Add `shared` to the existing
`modules.exercises` object, keeping the site's ID and document selection.

```json
{
  "site": {"id": "my-exercises"},
  "modules": {
    "exercises": {
      "documents": ["*"],
      "shared": {
        "repo": "owner/repository",
        "repoId": "REPOSITORY_ID",
        "category": "Solutions",
        "categoryId": "SOLUTIONS_CATEGORY_ID"
      }
    }
  }
}
```

All four strings are required.  Use [discussion overrides](#discussion-overrides)
to keep earlier threads for selected documents.  The optional `termPrefix` defaults to
`site.id`.  Problem threads use the giscus **specific** mapping with
`strict: "1"` and `inputPosition: "top"`.

**Compatibility contract.**  Once published, a problem's term must never
change.  Keep the prefix and the problem's original identity.

- A problem with a [stable tag](#stable-tags) uses `<termPrefix>/tag/<TAG>`,
  for example `my-exercises/tag/2C3D`.
- An untagged problem uses `<termPrefix>/<sheet ID>/<label>`.  The sheet ID
  is the leading timestamp, and the label is the problem's first LaTeX
  label.  For example, `20261215T015000--limits__workbook.tex` and
  `pr:one` give `my-exercises/20261215T015000/pr:one`.  The title slug
  never enters the term.  For plain filenames without a timestamp, keep
  the stem fixed as the sheet ID, for example `sheet` for `sheet.tex`.
- For a move or relabeling, [record the move](#splitting-a-chapter) in
  `modules.exercises.aliases`.  Put the original ID **first** after the
  destination in the TSV.  Use the original tag if there was one, otherwise
  the original `FILE.tex#label`.  This first alias determines the term even
  if the destination has a new tag.  Append later locations after it on
  subsequent moves.  Preserve this order when updating the TSV.

Renumbering and changes to a timestamped sheet's title leave the thread
intact.  Choose whether to tag an exercise before publishing its thread.
Adding a tag to a previously untagged problem without retaining its
original identity would change the term.

In both full-page and one-at-a-time mode, **Shared solutions** sits in
the same row as **Write solution** or **View solution**.  Press it to open
the panel below the row, and press it again to close it.  The panel starts
closed.  Printing omits the row and the panel.

Anyone can read the thread.  A single button, **Share my solution**,
appears above it.  The button stays enabled even without a local
solution.  Pressing it then shows “Write a solution first.”

Opening the thread loads an iframe from giscus.app.  Page [comments](#comments)
are optional.  The frame uses their `theme` and `lang` settings when
present, otherwise `preferred_color_scheme` and `en`.  Allow
`https://giscus.app` in `frame-src`.  The same sign-in and privacy
considerations as for the comments iframe apply.  The sign-in return
uses `tex-site-solution` to reopen the problem's thread.  Browsers without
support for atomic DOM moves warn before a reading mode switch reloads
threads and discards unposted drafts.

**Share my solution** copies the sheet title, problem number, label, local
date and current solution, ending with “Shared under CC BY 4.0.”  The
copy omits referee feedback.  It converts TeX math delimiters to GitHub
Markdown, keeps dollar math and code, and replaces
`\ref` and `\eqref` with the number on the sheet or the label in backticks.
GitHub does not define the workbook's own macros.

A short message beside the button tells the reader to paste the text
into the discussion and post it.  If clipboard access fails, the full
post appears selected in a read-only text box for manual copying.
Posts are public under the reader's GitHub name.  Editing a local
solution never changes a public post.

A successful clipboard copy saves the date and a hash of the original
solution under `SITE-ID:shared:PROGRESS-ID`, even if the reader decides
against posting.  A later edit shows “Changed since you last shared it.”
inside the panel while the solution is nonempty.  **Dismiss** deletes
the copy record.

### Reader storage and backups

**Never change `site.id` once readers have saved progress.**  Keep the origin,
site path, and the original ordered IDs when migrating an existing workbook.
By default, an ID is `FILE.tex#label`.  A site hook can preset
`data-progress-ids`.  When reading solutions, the first nonempty value wins.
Edits write to the first ID and clear aliases.  Unmarking clears the
completion for every ID in the array.

Progress stays in the browser by default.  Under the `SITE-ID:` prefix,
local storage holds marks, solutions, saved statement excerpts, feedback,
sharing dates and hashes, the require-solution setting, and timestamps for
edits and deletions.  A timestamp key is `SITE-ID:sync-timestamp:` followed
by the full progress key.
Statement excerpts are capped at 4,096 UTF-8 bytes.  Longer statements also
store a hash of the full statement.  The reading mode, last visit, and
selected card stay on the device.  Session storage can restore the position
within a card on reload.  Opening a sheet records the last visit and restores
the selected card.  When a reader has a sync code, sync starts automatically
on page load.

JSON backups contain marks, solutions, snapshots, feedback, sharing dates
and hashes, and any local history of records replaced by sync.  Import adds
marks and restores the first available solution, feedback and sharing record
per exercise, plus orphan records and replacement history.  The original
workbook client exports replacement history and leaves its existing
history in place during import.  Markdown
and JSON exports contain readable solution text.  Scripts on the same
origin can access browser storage.

#### Merging reader data

Keep the receiving site's ID and add `"importFrom": ["old-workbook"]` to
`modules.exercises`.  Use distinct site IDs without colons.  Both sites must
share the same scheme, host and port.  Preserve filenames, tags and progress
IDs, including their order.  A preview on another origin has its own storage.

On each page load, exercises checks for changes to the following local
storage records.  The browser imports changed sources in order before
rendering progress or starting sync.  Import leaves all source keys intact.
With sync connected, the merged records participate in the next encrypted
sync.  Explain this to readers before cutover.  Include the same option on
any custom chart that starts the exercises client.

| Key after the site ID and colon | Handling |
| --- | --- |
| `done:ID`, `solution:ID`, `statement:ID`, `feedback:ID`, `shared:ID` | Copy marks, solution text, statement snapshots, feedback and sharing records, including aliases and orphan IDs. |
| `require-solution` | Merge the single preference using the same timestamp rule. |
| `sync-timestamp:FULLKEY` | Rewrite both occurrences of the namespace.  A timestamp without a value records a deletion. |
| `sync-backup:replaced` | Translate the full keys inside the history, validate entries and merge without duplicates. |
| `reading-mode`, `last-visit`, `reading-card:PATH`, `reading-position:PATH` | Leave reading preferences, visits, selected cards and session positions on the original site. |
| `ai-settings:*` | Exclude provider selection, model preferences and API keys, including remembered keys. |
| `sync-code`, `synced-at`, `sync-attempt`, `reference-page:*` | Exclude sync credentials, sync status and cached references.  No session storage or unlisted keys are imported. |

For each full progress key, the later timestamp wins.  Missing timestamps
count as zero.  As in sync, a deletion wins a tie, then the lexically larger
value wins.  A different displaced value from either site goes into local
replacement history before active records change.  The usual limits apply
(three versions per key and 1 MiB total).  Deletions have no text to archive.

After a successful merge, `SITE-ID:imported:v1:SOURCE` stores a fingerprint
of the source progress keys, values, timestamps and replacement history,
plus a count of skipped records.  The next page load picks up edits from
old tabs.  An unchanged source needs no merge or sync lock.  **Clear** leaves
the marker and source data in place.

An invalid timestamp or malformed value skips just that record.  An
unreadable history counts as one skipped record.  The remaining data still
imports and syncs.  **Your progress…** shows the count beside the source.
If the browser blocks storage, exercises skips the import silently.  Both
copies share the origin's storage quota.  If a write fails, the page warns
the reader and pauses sync.  Free space and reload to retry.

To remove an old copy, close old tabs, reload the receiving index and check
the imported progress.  Export a backup first.  Skipped records and history
beyond the limits above may exist only in the old copy.  Under **Your
progress…**, choose **Remove data for old-workbook** and confirm.  This
removes every `old-workbook:` key in local storage and this tab's session
storage, including saved API keys.  It leaves the receiving site's data
and remote backups intact.  The button appears only while source keys
exist.  If old progress has changed, reload to import it before removal.

Version 1 JSON exports use bare progress IDs.  The importer still accepts
these files, translates full keys in `replacedEntries` from listed sites,
and accepts an explicit `siteId` or `site.id` for the receiving site or a
listed source.  Manual import keeps its usual restore semantics and writes
fresh timestamps.  Export a backup before restoring an older file.

#### Splitting a chapter

1. Move the problem to the new TeX file and keep its LaTeX label.  Include
   the new file in the exercises module's `documents` globs.
2. Set `"aliases": "exercise-aliases.tsv"` in `modules.exercises` and add a
   row to that file.  Use literal tabs between the new ID and each old ID.
   `FILE` is the full source filename, including any date or keyword
   parts such as `20261125T000000--slope-method__workbook.tex`.  If the
   old problem had a stable tag, retire it in the registry, run
   `tex-site tags assign` to give the new location its own tag, and list
   the old tag first, followed by the old filename and label.  For an
   untagged problem, omit the tag column.

   ```tsv
   chapter-part-2.tex#prob:roots	2ABC	chapter.tex#prob:roots
   ```

3. Publish the split and ask readers to reload any open workbook tabs before
   editing.  If a reader has already saved a solution under the new ID, a
   later edit from a tab still running the old page saves under the old ID.
   The moved page displays the first nonempty solution in its ID array, so
   the new ID's solution can hide the old tab's edit.  JSON progress backups
   can include both saved records, and backups include the local copy that
   sync keeps when it replaces a record.

Commit the TSV with the site sources.  Each row has a destination followed
by one or more old IDs.  Use `FILE.tex#label` for the destination and either
`FILE.tex#label` or a bare stable tag for an old ID.  Labels containing
whitespace cannot be used in the TSV.  Blank lines and lines beginning
with `#` after optional whitespace are ignored.  A destination matches the
exercise's current filename and label or an existing preset ID of that
form.  The build appends old IDs in file order after the default or preset
IDs, skipping duplicates.

With stable tags enabled, a bare old tag must be retired in the registry.
Progress aliases come from the TSV.  The registry's `retired -> TAG` syntax
records a citation merge.  The build checks old IDs on each new or edited
row against the previous deployment's progress arrays, the tag registry,
and LaTeX labels at the Git base commit when available.  An unverified old
ID triggers a warning, or stops the build with `--strict`.  Unknown
destinations, old keys shared by two exercises, and any failed exercise
sheet stop the build when aliases are configured.  If another exercise
reuses an old filename and label, give that exercise a fresh label or
preset it with a fresh progress ID so the old key can still follow the
moved exercise.

Readers can open the moved exercise and see their saved marks, solutions,
and feedback under the old IDs.  The alias lookup itself leaves saved
records in place until the reader changes them.  Keep the aliases for
readers who may return later or import an older backup.  If you move an
exercise again, use the latest ID as the destination and list all prior IDs
on its row.  For [shared solutions](#shared-solutions), keep the original
ID first among the old IDs.  If you retire the destination exercise, remove
its alias rows so they cannot attach to a later exercise that reuses its
label.  The build warns when a destination matches by filename and label at
a location with a retired tag.

### Sync setup

With sync enabled and a reader connected, the browser sends encrypted
snapshots to the site's own Worker.  Snapshots contain marks, solutions,
statement excerpts, feedback, sharing dates and hashes, and the
require-solution setting.  The sync code, reading position, provider keys,
and history of replaced records stay on-device.  The Worker receives an
opaque identifier, ciphertext, and HTTP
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

### Tutor

Set `"tutor": true` in `modules.exercises` to add **Tutor** beside
**One at a time** on sheets with labeled problems.  **Copy tutor prompt**
gives the reader a prompt to paste into a chat app.  **Share tutor prompt…**
opens the browser's share sheet where supported.  The prompt contains the
sheet title, ID, links, and the full problem list with completion status.
Pasting or sharing it sends those details to the chosen app.  Drafts,
feedback, and credentials stay out of the prompt.

The default instructions ask the tutor to fetch the sheet's LaTeX source,
help the reader one step at a time, and return solutions and completion
marks in one code block when asked to **export**.  Copy that code block and
paste it into **Paste from tutor**.  Review the preview before saving.
Replacements and warnings start unchecked.  Use **Undo** to restore the
previous solutions and completion marks before leaving the page.  Imported
solutions are saved in the browser like typed solutions and participate in
encrypted sync when configured.  Tutor itself makes no chat API requests.

Use `"tutor": {"instruction": "..."}` to replace the default instructions.
Include the [export format](../modules/exercises/tutor.js) in the replacement
if readers will import solutions.  The client appends the sheet details and
problem list.  Tutor publishes the same public `STEM.txt` source companion
as feedback, including on sites that enable Tutor alone.

### Feedback setup

With one or more providers or Tutor enabled, the build publishes a public companion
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

## Search and backlinks

Enable search to add a search box below the index title or the exercises
module's **Continue** link.  It searches TeX note titles, linked section
headings, and the text of selected labeled statements.  The browser fetches
the public index from the same origin when the reader enters a query.
Queries, ranking, and snippets stay in the browser.  Math in results uses
the source note's macros when MathJax is available on the index.

```json
{
  "modules": {
    "search": {
      "searchKinds": ["definition", "theorem", "exercise"],
      "backlinks": true,
      "backlinkKinds": ["theorem", "lemma"]
    }
  }
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `documents` | `["*"]` | Case-sensitive globs for the TeX basenames participating in search and backlinks. |
| `searchKinds` | `["definition", "theorem", "proposition", "lemma", "corollary", "exercise", "problem"]` | Environments whose labeled statements are searchable.  Use `[]` for titles and sections only. |
| `backlinks` | `false` | Show **Used in** at labeled statements with incoming references. |
| `backlinkKinds` | Same default list as `searchKinds` | Environments eligible to receive backlinks.  Use `[]` to omit all backlinks. |
| `backlinkSourceKinds` | All labeled statement kinds | Environments eligible to be named as the source of a backlink. |
| `output` | `"search.json"` | Top-level JSON filename, using ASCII letters, digits, dots, underscores or hyphens, and starting with a letter or digit.  Reserve it for the build.  Preview and deployment include it automatically. |
| `label` | `"Search the site"` | Accessible name and placeholder text for the search field. |
| `chapterMeta` | Unset | Name of a site-supplied HTML `meta` tag whose `content` is the note's chapter identifier.  When set, only notes with a nonempty value participate.  Otherwise the module uses each note's title. |

Backlinks use links to statement anchors in the converted notes, including
references produced by standard LaTeX `\ref` and `xr-hyper`.  Repeated
citations from the same statement share one backlink.  Cross-note
references from prose or other environments link to their source note.
The build recomputes search and backlinks from the available HTML of the
selected collection after conversion and before `build.after`, including
pages carried forward from the previous snapshot.

If you build in place, add the generated JSON filename to your site's
`.gitignore`.

With a Content Security Policy, allow same-origin scripts and styles on the
index, same-origin styles on pages showing backlinks, and same-origin fetches
on the index.  The search module uses the existing MathJax loader if present.
To theme the search box, set `--tex-site-search-border` and
`--tex-site-search-muted` in your site's CSS.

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

Apart from `documents` and `overrides`, options are strings.  `repo`, `repoId`, `category`, and `categoryId` are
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

### Discussion overrides

Add an `overrides` array independently to `modules.comments` and
`modules.exercises.shared`.  Keep the defaults in each object for other
sheets.  The first matching entry wins, using the same case-sensitive TeX
basename globs as `documents`.  Give all four repository and category
fields together, or omit all four to change only the term.

For page comments, add this array to `modules.comments`.

```json
{
  "overrides": [{
    "documents": ["old-*.tex"],
    "repo": "owner/old-workbook", "repoId": "OLD_REPO_ID",
    "category": "Announcements", "categoryId": "OLD_ANNOUNCEMENTS_ID",
    "pageTerm": "old-workbook/{stem}"
  }]
}
```

`pageTerm` selects the [specific term mapping](https://giscus.app/).
The [giscus client](https://github.com/giscus/giscus/blob/main/client.ts)
turns the old pathname `/old-workbook/old-sheet.html` into
`old-workbook/old-sheet`.  The template above reproduces it with the
current URL's filename stem.  For a renamed sheet, give the literal old term
instead.  Both iframe and script transports keep the current page URL for
sign-in and backlinks.  Without `pageTerm` the configured mapping applies.

For problem threads, add this array to `modules.exercises.shared`.

```json
{
  "overrides": [{
    "documents": ["old-*.tex"],
    "repo": "owner/old-workbook", "repoId": "OLD_REPO_ID",
    "category": "Solutions", "categoryId": "OLD_SOLUTIONS_ID",
    "termPrefix": "old-workbook"
  }]
}
```

This keeps the term `old-workbook/tag/E268` for a problem tagged `E268`.
The usual alias and filename rules still select the problem identity.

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
checks for stale files before planning.  When only some rows of the table
change, the build rebuilds the notes that read those rows and, through
their aux files, the notes that cite them.  See
[Plan the build](building.md#plan-the-build).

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

### Area labels

Put a property drawer immediately after each level-one heading that
belongs to an area.  Use one or more uppercase ASCII letters for its code.

```org
* Part I
:PROPERTIES:
:LABEL_PREFIX: TEN
:END:

- [[file:limits.html][TEN 1. Limits]]
- [[file:products.html][TEN 2. Products]]
- [[file:aside.html][TEN S1. An aside]]
```

Run `tex-site chapters update` as usual.  Each code starts at 1 and
continues across includes and later headings with the same code.  A heading
without the property resumes the ordinary sequence.  Named labels keep
their suffix without advancing a counter.  Put `W1` under an unprefixed
heading to keep it as `W1`.  Use full labels such as `TEN S1` in
`stable-tags.assignChapters`.

A normal space separates the code and number in the Org link, the generated
LaTeX table and HTML.  The code appears where a chapter is named: in
HTML titles and headings, chapter metadata, Org pages, the collection
PDF's contents and bookmarks, and references to a chapter, where
`Chapter~\ref{t3-chap}` prints “Chapter TEN 3”.  A sheet prints the
numbers below the chapters of its own area without the code.  In `TEN 3`
the sections read “§3.1” and the problems “Problem 3.2.1”, both in the
PDF and in HTML, and a reference from `TEN 5` prints “Problem 3.2.1” as
well.  A reference from another area keeps the code, as in “Problem TEN
3.2.1”.  Tag pages, search results, backlinks and **Continue** show a
sheet's numbers next to its title or chapter label.  To show labels on
several Org pages, include the same chapter lists in those pages and once
each in the chapters index.

With area labels, the table defines `\thechap` as a robust command.  It
prints the code unless a period follows and the sheet that prints it is
in the same area, as in `\thechap.\arabic{section}`.  Each aux file
records its sheet's area, which the converter reads to print the same
numbers in HTML.  A note that cites these numbers through `xr-hyper`
without loading the table prints them in full, as in “Problem TEN 3.2.1”
and “Chapter TEN 3”.  In prose, cite the sheet with `Chapter~\ref{chap}`
rather than `\thechap`.  Give every numbered chapter a code or a named
label such as `W1`, since a bare `2.1.1` would otherwise also fit an
unprefixed Chapter 2.

### Collection PDF

Set `modules.chapters.book` to an object to publish one PDF containing the
complete chapters collection.  The book uses the PDFs from the current
snapshot, including PDFs carried forward from an earlier build.  It has a
cover, a table of contents, and PDF bookmarks for the Parts and sheets.
The cover and contents use Roman page labels.  The sheets use continuous
Arabic page labels.  Links inside a sheet remain available in its standalone
PDF.  The assembled copy of a sheet loses those links during inclusion.

```json
{
  "modules": {
    "chapters": {
      "book": {
        "output": "collection.pdf",
        "frontLinks": ["Overview"],
        "siteUrl": "https://example.org/notes/"
      }
    }
  }
}
```

| Book option | Default | Meaning |
| --- | --- | --- |
| `output` | `"book.pdf"` | Site-relative PDF path, using letters, digits, periods, underscores and hyphens in its components.  Reserve it for the book. |
| `title` | Org `#+TITLE`, then `site.title`, then `"Collection"` | Cover title and PDF metadata title. |
| `author` | `site.author` | PDF metadata author. |
| `subtitle` | `"The whole collection in one file"` | Cover subtitle.  Use `""` to omit it. |
| `opening` | First prose paragraph before the index's links, list or headings | Org text for the cover, converted with Pandoc.  Use `""` to omit it. |
| `repositoryUrl` | URL from `site.githubRepository`, when set | Repository link in the cover's build credit.  Use `""` to omit it. |
| `siteUrl` | Omitted | Site link below the build credit. |
| `frontLinks` | `[]` | Exact labels of unnumbered note links on navigation lines beginning with an Org link before the first Part.  The links use index order and leave chapter numbering and `chapters.tex` alone. |
| `linkText` | `"the whole collection as one PDF"` | Link text in the Org macro. |
| `linkPrefix` | `""` | Plain text inserted just before the link in HTML.  Use `" · "` to append it to an existing navigation line. |

Use the chapters index (usually `index.org` or its includes) for the book's
title, opening, and reading order.  In the site index, use
`{{{book-link}}}` where you want the link followed by its page count,
`{{{book-pages}}}` for just the count, and `{{{updated}}}` for the
source commit's date.  The build supplies these macros to the index export
without changing the Org source.  If you export the index outside tex-site,
you can supply fallback definitions in the index or in an Org include.
If the book build fails, the index still gets the update date and the
book link and count render empty.

The book runs after TeX conversion and before Org export and `build.after`.  The PDF
is included in previews and deploys automatically.  The build records the
generated path and removes the previously generated PDF when the book is
disabled, renamed, or fails to build.

#### Several books

Use `modules.chapters.books` in place of `book` to publish a PDF for
each reading list.  Keep the full catalogue in `modules.chapters.index`
for chapter numbering.  Each book requires an Org `index` within the site
and a distinct PDF `output`.  It accepts all the cover and link options
above.  Its own index and includes supply the title, opening, Parts,
front links and sheet order.  Sheets that also appear in the catalogue
keep their catalogue numbers.  For example, the second book can start
with Chapter 12.  A sheet can appear in more than one book.

```json
{
  "modules": {
    "chapters": {
      "index": "all.org",
      "books": [
        {
          "name": "intro",
          "index": "intro.org",
          "output": "downloads/introduction.pdf",
          "title": "An introduction",
          "frontLinks": ["Overview"],
          "linkText": "Download the introduction"
        },
        {
          "index": "topics.org",
          "output": "topics.pdf",
          "linkText": "Download the selected topics"
        }
      ]
    }
  }
}
```

With this configuration, put `{{{book-link-intro}}}` on the introduction
page and `{{{book-link-topics}}}` on the topics page.  Both macros work
on any Org note or the site index, including in shared Org files.
Use `{{{book-pages-intro}}}` for just the page count and `{{{updated}}}`
for the source date.  The macro suffix is the book's `name`, which
defaults to the output filename without its directory and final `.pdf`.
Names must be unique ignoring case and use only ASCII letters, digits,
underscores and hyphens.  Define the same named macros in your fallback
file if you also export outside tex-site.

The build reuses each PDF and its page count while its sheet PDFs,
order, contents entries, cover settings and template stay the same.  A
sheet PDF that differs only in the creation and modification dates and
file identifier that pdfTeX writes on every run counts as the same.
A reused book keeps its original build date and revision.  A missing PDF
is regenerated.  If one book fails, its macros expand to empty text and
the other books remain available.  When removing a book, remove its
macro calls or provide fallback definitions.

#### Local requirements

Local builds use `pdflatex` with `pdfpages` (which pulls in `eso-pic`
and `pdflscape` on TeX Live), `hyperref`, `amsmath`, and `amsfonts`.
The Action's default TeX Live package list covers these.  When replacing
`latex.texlive.packages`, include `pdfpages` with `scheme-basic` or
`collection-latex`, or use a scheme or collection that includes them
(such as `scheme-small`, `collection-latexrecommended`, or
`collection-latexextra`).  A package-by-package installation can list
`latex-bin`, `amsfonts`, `hyperref`, and `pdfpages`, plus the packages
needed for the standalone notes, including `latexmk`.  Include `cm-super`
for scalable fonts on the cover and contents pages.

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
| `firstTag` | `2222` | Lowest tag to allocate, as four characters of the tag alphabet.  New tags continue after the highest registered tag or start here, whichever is later.  Gives each site its own block, so that two registries can later be merged. |
| `assignDocuments` | `["*"]`, or `[]` when either collection selector is set | TeX basename globs eligible for new tags. |
| `assignParts` | `[]` | Also allocate in matching level-one Org headings.  Uses the chapters collection index, or `index.org`. |
| `assignChapters` | `[]` | Also allocate in chapters with these exact collection numbers or names, such as `["S1","S2"]`. |
| `environments` | `["problem","exercise","theorem","proposition","lemma","definition"]` | Statement environments to allocate and describe. |
| `frontMatter` | `[]` | Basename globs for introductory sheets.  These sort first and use their chapter name directly.  The aux label `chap` supplies the chapter name or number, with the collection number or filename stem as a fallback. |
| `introductionFile` | Built-in citation instructions | Trusted site-relative HTML fragment between the list heading and table. |
| `listModules` | `[]` | Enabled modules with browser assets to load on `tags.html`, in order, before `listAssets`.  The list receives the site ID, configured title, and the selected modules' options in `tex-site-config`.  Use `["reference-previews"]` to preview linked statements. |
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
| `indexOnly` | Optional boolean | With `true`, exclude the module's assets, options, and Elisp hooks from TeX page conversion.  Set `index` as well to activate the module on the index. |
| `options` | Optional object | Module-specific keys accepted by the CLI, with types `"string"`, `"strings"` (an array of strings), `"boolean"`, a nested options object, or a one-element array describing a list of objects.  Browser modules get `documents` automatically. |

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
can preset attributes.  The exercises hook uses any preset `data-progress-ids`
as its starting array, or supplies a default based on the source filename
and label.  The build appends configured aliases to that array.  Index links
use the expanded arrays, and the build updates corresponding custom
`data-flowchart-progress` arrays.  If a flowchart array names multiple
moved exercises, the build warns and leaves that array alone.  Feedback
uses the array for saved records and its first ID to locate the exercise
in the TeX context.
See the [public Elisp API](extending.md).
