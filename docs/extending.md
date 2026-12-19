# Extend TeX HTML with Emacs Lisp

List site-relative files such as `site.el` in [`build.elisp`](config.md#build).
Start each with `;;; -*- lexical-binding: t; -*-`.  For CSS or JavaScript
that belongs on every TeX page, use [`site.assets`](config.md#site).

```elisp
;;; -*- lexical-binding: t; -*-
(defun my-site-annotate (_aux-file)
  (when (equal tex2html-source-file "parity.tex")
    (tex2html-insert-head "<meta name=\"topic\" content=\"number theory\">\n")))

(add-hook 'tex2html-postprocess-html-functions #'my-site-annotate)
```

For each TeX page, the converter determines the active modules, loads
their Elisp, then loads site Elisp in the order listed in `build.elisp`.
It runs core Pandoc postprocessing and then
`tex2html-postprocess-html-functions`.  Each function receives the
content-root-relative aux filename, such as `parity.aux`, with the generated
HTML as the current buffer and the content root as `default-directory`.
Site hooks run before module hooks.  The converter then adds the module
configuration block and module assets, followed by `site.assets`.

The index loads site Elisp before export and uses
`tex2html-index-export-options`, an additional Org HTML export options
plist.  Modules that opt into the index can add fields to listing entries and
can annotate the exported index with the hooks below.  The TeX HTML hook
runs only during TeX conversion.

## Public v1 API

| Name | Contract |
| --- | --- |
| `(tex2html-html-attribute NAME TAG)` | Read a single- or double-quoted attribute from an HTML opening tag string.  Return its escaped string value or `nil` for a missing attribute.  Preserves match data. |
| `(tex2html-insert-head &rest MARKUP)` | Insert markup strings just before `</head>` in order, preserving point.  A buffer without a closing head tag is left alone. |
| `(tex2html-label-number-hash-table AUX-FILE)` | Read LaTeX labels and their printed numbers as string-to-string entries in an `equal` hash table.  During file postprocessing, [area numbers](modules.md#area-labels) read as they print in the current note.  A missing or unreadable aux file yields an empty table. |
| `(tex2html-config-get KEYS &optional DEFAULT DIRECTORY)` | Look up a list of string keys in `config.json` in `DIRECTORY` or the current directory.  Return `DEFAULT` for a missing or nil value.  JSON objects and arrays are returned as alists and lists. |
| `tex2html-source-file` | The TeX source basename, including `.tex`, bound during file postprocessing. |
| `tex2html-active-modules` | Hash table mapping module names to JSON options for the current TeX page or index.  Treat it as read-only.  Objects are hash tables and arrays are vectors. |
| `tex2html-postprocess-html-functions` | TeX HTML hook with the calling convention and order described above. |
| `tex2html-index-listing-entry-functions` | Functions that receive a listing entry alist and return the updated alist.  Each entry includes a `source` filename. |
| `tex2html-index-postprocess-html-functions` | Hook run with the exported index HTML as the current buffer, before asset injection. |
| `tex2html-index-export-options` | Additional Org export options for the index, bound during index generation. |

These functions, variables, and hook contracts are stable within v1.
Everything else in the engine's Elisp is private.  See the [HTML
contract](html-contract.md) for the markup that extensions can rely on.
