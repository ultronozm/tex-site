# Example site

The example has a standalone theorem in [sample.tex](sample.tex) and two
labeled exercises in [exercises.tex](exercises.tex).  The exercise controls
are enabled for the second note through [config.json](config.json).
The build uses the engine's index and stylesheet.

Run this command from the tex-site repository root.

    bin/tex-site preview --root example --port 8000

The **Publish example** workflow runs on demand.  It publishes the snapshot
to the deploy-example branch, with the site under example/index.html.
