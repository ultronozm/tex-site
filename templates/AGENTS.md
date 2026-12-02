# Working on this TeX site

- Keep notes compiling without the site by using only markup that LaTeX
  understands.  Follow the [tex-site agent checklist](https://github.com/ultronozm/tex-site/blob/v1/docs/agents.md).
- Put standalone notes at the root.  Keep published filenames and labels
  stable.  Follow the [publication and build trust rules](https://github.com/ultronozm/tex-site/blob/v1/docs/guide.md#trust-model).
- Change source files, configuration, or site scripts.  Never hand-edit
  generated files or the deploy branch.  Enable modules or shell escape
  only at the user's request.
- Use `tex-site check` and `tex-site preview` with the same engine ref as
  the Action.  Check the Actions summary after a push.
