# Working on this TeX site

- Follow the [tex-site agent checklist](https://github.com/ultronozm/tex-site/blob/v1/docs/agents.md).
- Put standalone notes at the root.  Keep published filenames and labels
  stable.  Treat all tracked files as publishable and keep secrets out.
- Change source files, configuration, or site scripts.  Never hand-edit
  generated files or the deploy branch.  Enable modules or shell escape
  only at the user's request.
- Use `tex-site check` and `tex-site preview` with the same engine ref as
  the Action.  Check the Actions summary after a push.
