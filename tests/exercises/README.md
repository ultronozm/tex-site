# Exercises compatibility tests

From the repository root with Node 26, Chrome, and the
[local build tools](../../docs/guide.md#install-local-tools) installed, run:

```sh
node --test tests/exercises/*.test.mjs
```

Set `CHROME_BIN` to use another Chrome or Chromium executable.  Where Chrome
cannot start child processes, use Chromium Headless Shell with
`CHROME_BIN=/path/to/chrome-headless-shell CHROME_SINGLE_PROCESS=1`.  The
shared-solutions tests need Chrome 133 or later, which moves an iframe with
`moveBefore` instead of asking before reloading it.  The harness dismisses
an unexpected dialog and records it as a page error.  The suite
uses DevTools pipes and intercepts requests locally.  It needs no public
service, listening port, or API key.  To run only the Node client and Worker
tests, run `node --test tests/exercises/{client,worker}.test.mjs`.

The frozen reference is from Paul Nelson's GRH workbook, commit
[`d4348ec`](https://github.com/ultronozm/grh-workbook/tree/d4348ecae08675b80ed0e338f7c835ccf5db0936).
The index panel excerpt is from its `index.org` (CC BY 4.0).  The reference
files are kept byte-for-byte, and the browser harness substitutes the old
client's endpoint only in the served response.  Both versions run on the
same origin and nested path against the template Worker with in-memory KV.

The full basic fixture in `tests/fixtures/basic` additionally checks the
converter's annotations, index, module assets, and published context.

## Live check before releasing shared solutions

The browser tests stub giscus.  In the ERH preview, use the real **Solutions**
announcement category.  In both full-page and one-at-a-time mode, sign in
from a problem thread and check that the return opens that problem and
clears the session token from the URL.  Post, reply and sign out.  For a
problem without a thread, verify that the first post creates a discussion
in **Solutions** with [the expected term](../../docs/modules.md#shared-solutions)
as its title and a link back to the problem.
