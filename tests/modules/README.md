# Browser module demo

Run the following command at the repository root.

```sh
python3 -m http.server
```

Open `http://localhost:8000/tests/modules/demo.html` in a browser.

1. Toggle completion with the mouse or keyboard.  The count should update from
   `0 of 2 done` to `1 of 2 done`.  Open **Notes / solution**, enter
   `**Even** because $2(a+b)$ is a multiple of two.`, and choose **Save
   note**.  Reload to check that the note and completion persist.
2. Open **Exercise progress**, export a backup, clear the page, and import the
   backup.  Confirm that the note and completion return.  To check the
   statement-change notice, edit the first exercise's statement in the HTML
   file after saving a note and reload.
3. Hover over the references or Tab to them.  Try the same-page theorem
   and the same-origin HTML link, then press Escape to dismiss the preview.
4. The **Discussion** disclosure should start closed and show the host in its
   summary.  The demo uses placeholder Discussion settings.  Keep it closed for
   an offline demo.

The demo shows raw TeX by default so it works without external assets.  If you
already have a local MathJax 3 distribution, make its `es5` directory available
at `tests/modules/mathjax/` and open `demo.html?mathjax`.  Keep that local copy
out of version control.

Run the pure-function tests with `node --test tests/modules/exercises.test.js`.
