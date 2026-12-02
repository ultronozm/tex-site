# Migrate to tex-site v1

The July 2026 layout copied the engine into each child repository and
merged upstream changes.  In v1, the child calls a tagged composite Action
from its own workflow.

## Replace the copied engine

1. Work on the child source branch.  Review local edits to the old scripts
   and workflows.  Save any site behaviour you still need as described below.
2. Remove the copied engine and its two workflows from the source branch.

   ```sh
   git rm --ignore-unmatch -- compile.sh convert.sh make-index.sh tex2html.el
   git rm --ignore-unmatch -- .github/workflows/build.yml .github/workflows/make-index.yml
   ```

3. Copy the [v1 workflow](../templates/workflow.yml) to
   `.github/workflows/site.yml`.  Keep full-history checkout and
   `contents: write`.  Adjust the push trigger if your source branch is
   different from `main`.  Keep the old deploy branch name if Pages
   already uses it.  Use the template's `@v1` or pin the action to
   `ultronozm/tex-site@v1.0.0`.
4. Keep your notes, input files, and `config.json`.  Merge the
   [starter ignore rules](../templates/.gitignore) into your own and
   replace or update the child [AGENTS.md](../templates/AGENTS.md).
   Keep a custom `index.org` or `tex.css` to continue using it.
   Remove a stock copy if you want to use the engine's default.
5. Check the [configuration reference](config.md).  The existing `exclude`,
   `boxed-environments`, and `site` keys are accepted.  Set
   `site.githubRepository` and `site.sourceBranch` for history links.
   Add `latex.texlive.version` set to `"2025"` if you need to keep the
   old upstream pin. v1 uses current TeX Live by default.  Keep full
   shell escape off unless the notes require it.  Enable modules explicitly.
6. Preview with the [matching CLI](guide.md#preview-locally).  To test
   deployment before switching the Pages snapshot, dispatch **Publish site**
   on your migration branch with `deploy_branch` set to `deploy-test`
   once the new workflow is available on the default branch.  For the live
   build, merge the source changes, use the normal deploy branch, and
   check the Actions summary and Pages site.  The first v1 build against
   a legacy snapshot rebuilds all notes because the old snapshot lacks
   v1 build metadata.

## Move local converter changes

Put site-only Emacs Lisp in a separate file such as `site.el` and list it
in `config.json`.

```json
{
  "build": {
    "elisp": ["site.el"]
  }
}
```

Start the file with `;;; -*- lexical-binding: t; -*-`.  Use the
[public Elisp API](extending.md) to register HTML postprocessing
functions.  Migrate shell-based steps to
[build hooks](config.md#shell-hooks), and place browser scripts in the
child repository with `site.assets`.  Use `build.deploy` for any extra
generated files.  Review the [HTML contract](html-contract.md).

### Update HTML regexes

Statement opening tags now carry `data-tex-kind` and, when available,
`data-tex-number` after the `class` attribute.  If a site hook previously
matched Pandoc's HTML with a regex, allow extra attributes between the
closing quote of `class` and the final `>`.

## Keep existing reader data

If readers already have exercise progress or notes on the same origin,
set the required `site.id` to match their existing storage namespace.
Exercises read `<site.id>:done:<exercise-id>`,
`<site.id>:solution:<exercise-id>`, and
`<site.id>:statement:<exercise-id>`.  Keep the old exercise IDs too, or
preserve them as aliases in [`data-progress-ids`](modules.md#exercises).
For a move to a new origin, readers can export before moving and import
the JSON on the new site.

## Check the output

- The index and note artifacts keep their existing paths when the source
  filenames stay the same.  The same workflow now builds the index before
  it pushes the snapshot.
- The snapshot adds `tex-site/build.json` and assets for enabled modules.
  Default `tex.css` is published at the root when the child lacks it.
- TeX HTML gains source metadata, a module config block and statement
  attributes.  Cross-reference links now use the target's unprefixed labels.
  Compare representative equations, citations and proof blocks with your
  previous output, especially if you had local HTML postprocessing.
- The Actions summary still includes the TeX cross-reference report and now
  also reports built-site links and anchors.  It reports failed notes even
  when their previous PDF and HTML can be carried forward.  The snapshot
  includes the tracked sources.

## Future upgrades

Use the [changelog](../CHANGELOG.md) to review releases.  A workflow on
`@v1` follows the moving major tag on its next run.  To take a specific
release or roll back, change the exact ref in `.github/workflows/site.yml`
and use the same ref locally.  Preview the changes, then check the next
Actions run and live site.

Releases within v1 preserve configuration compatibility and existing
output URLs.  Upgrade across major versions deliberately and follow that
version's migration instructions.  Engine upgrades now use the Action ref
in the child workflow.
