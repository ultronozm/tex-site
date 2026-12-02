# Working on this TeX site

- Put standalone notes at the repository root as `*.tex` or `*.org`. Put
  shared inputs and bibliographies in subdirectories, or list top-level
  input-only TeX files under `exclude` in `config.json`. Keep source filenames
  stable because they determine the public URLs.
- Make site-specific changes in `config.json`, content, or scripts invoked by
  the build hooks. Supply `index.org` or `tex.css` to replace an engine default.
  Add an explicit document list under `modules.exercises.documents` to enable
  exercise controls on those notes.
- Use `tex-site check` to validate configuration and the toolchain.
  `tex-site preview --port 8000` builds locally into `_site` and serves it.
  `tex-site build --all` rebuilds all tracked notes in place.
  `tex-site convert FILE.tex` renders a single note. Use a CLI checkout at the
  same version as the Action.
- Make corrections in source. Never hand-edit the deploy branch, generated
  HTML, PDFs, aux files, `listing.json`, or the generated `tex-site/` directory.
  The workflow recreates the deploy branch from the source branch.
- To upgrade, read the tex-site release notes, update the version in
  `.github/workflows/site.yml`, and preview with the matching CLI.
