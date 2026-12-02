# Browser module demo

Run the following command at the repository root.

```sh
python3 -m http.server
```

Open `http://localhost:8000/tests/modules/demo.html` in a browser.

1. Toggle completion with the mouse or keyboard.  Marking one exercise
   should show `1 of 2 done`.  Choose **Write solution** and enter
   `**Even** because $2(a+b)$ is a multiple of two.`  The editor saves as you
   type.  Choose **Done** and reload to check that the solution and completion
   persist.
2. Choose **One at a time** to navigate the two exercises with reading cards.
   Edit the first exercise's statement in the HTML and reload.  Open its saved
   solution to check the statement-change notice.
3. Hover over the references or Tab to them.  Try the same-page theorem
   and the same-origin HTML link, then press Escape to dismiss the preview.
4. The **Discussion** disclosure should start closed and show the host in its
   summary.  The demo uses placeholder Discussion settings.  Keep it closed for
   an offline demo.

The demo shows raw TeX by default so it works without external assets.  If you
already have a local MathJax 3 distribution, make its `es5` directory available
at `tests/modules/mathjax/` and open `demo.html?mathjax`.  Keep that local copy
out of version control.

See [the exercises tests](../exercises/README.md) for automated coverage.
