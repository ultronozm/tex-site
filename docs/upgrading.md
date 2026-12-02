# Upgrading

## Choose a version

In `.github/workflows/site.yml`, `ultronozm/tex-site@v1` follows the moving
major tag: each run uses the latest v1 release.  Use an exact tag such as
`ultronozm/tex-site@v1.0.0` to pin a release or to roll back to one.  Read
the [changelog](../CHANGELOG.md) before moving to a new release.

tex-site follows semantic versioning.  Releases within v1 keep the
configuration keys, the [public Elisp API](extending.md), the
[HTML contract](html-contract.md) and existing output URLs compatible.  A
change that breaks any of them waits for v2, with upgrade instructions in the
changelog.  Keep published filenames and labels stable to preserve links
when you edit notes.

## Keep the local checkout in step

Use the same version for local previews.  If your local clone follows the
moving `v1` tag, run these commands in the clone to fetch the moved tag and
check out the commit it now points to:

```sh
git fetch --tags --force
git checkout --detach refs/tags/v1
```

## Test an upgrade

Preview locally with the new version first.  To test the deploy as well,
change the version on a branch, push it, and dispatch **Publish site** on
that branch with `deploy_branch` set to `deploy-test`.  Read the Actions
summary and look at the `deploy-test` branch; the live site is unaffected.
Then merge the branch.

A new engine version rebuilds every note once, because the build records
the engine it used.
