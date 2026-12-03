;;; -*- lexical-binding: t; -*-

(ert-deftest tex2html-stable-tags-badges-and-progress ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "config.json"
     "{\"modules\":{\"stable-tags\":{\"registry\":\"ids.tsv\"},\"exercises\":{\"documents\":[\"*\"]}}}")
    (tex2html-test--write "ids.tsv"
                          (concat "2222\t20261001T120000\n2223\t20261001T120000\ts\n"
                                  "2224\t20261001T120000\tx&y\n2225\t20261001T120000\tz\tretired\n"
                                  "2226\t20261001T120000\tz\n2227\t20261001T120000\tcustom\n"))
    (let* ((file "20261001T120000--lesson.tex")
           (html (tex2html-test--page
                  file (concat "<h1 class=\"title\">A</h1><h2 id=\"s\">B</h2>"
                               "<div class=\"problem\" id=\"x&amp;y\"></div>"
                               "<div id=\"z\" class=\"exercise\"></div>"
                               "<div class=\"exercise\" id=\"fallback\"></div>"
                               "<div id=\"custom\" class=\"problem\""
                               " data-progress-ids=\"[&quot;preset&quot;]\"></div>"))))
      (dolist (pair '(("2222" . "A ") ("2223" . "B ") ("2224" . ">")
                      ("2226" . ">") ("2227" . ">")))
        (should (string-search (format "%s<a class=\"stable-tag\" href=\"tag/%s.html\""
                                       (cdr pair) (car pair)) html)))
      (should-not (string-search "tag/2225.html" html))
      (dolist (ids (list (format "[&quot;2224&quot;,&quot;%s#x&amp;y&quot;]" file)
                         "[&quot;2226&quot;]"
                         (format "[&quot;%s#fallback&quot;]" file)
                         "[&quot;preset&quot;]"))
        (should (string-search (format "data-progress-ids=\"%s\"" ids) html))))))

(ert-deftest tex2html-stable-tags-missing-destination ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"stable-tags\":{}}}")
    (tex2html-test--write "tags.tsv" "2222\tsheet\ts\n")
    (should-error (tex2html-test--page "sheet.tex" "<h1>Heading</h1>"))))

(ert-deftest tex2html-exercise-aliases-follow-original-ids ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "config.json"
     (concat "{\"modules\":{\"stable-tags\":{},"
             "\"exercises\":{\"documents\":[\"*\"],\"aliases\":\"moves.tsv\"}}}"))
    (tex2html-test--write "tags.tsv"
                         (concat "2222\tnew\ttagged\n2223\tnew\treused\tretired\n"
                                 "2224\tnew\treused\n2225\told\ttagged\tretired -> 2222\n"
                                 "2226\tother\ttagged\tretired -> 2222\n2227\tnew\tcustom\n"))
    (tex2html-test--write
     "moves.json"
     (json-encode [["new.tex#plain&simple" "old.tex#plain&simple" "earlier.tex#plain&simple"
                    "old.tex#plain&simple" "new.tex#plain&simple"]
                   ["new.tex#tagged" "2225" "old.tex#tagged" "new.tex#tagged"]
                   ["earlier.tex#custom" "first.tex#custom"]
                   ["new.tex#custom" "second.tex#custom"]
                   ["earlier.tex#custom" "third.tex#custom" "second.tex#custom"]
                   ["new.tex#reused" "old.tex#reused"]]))
    (let ((process-environment (copy-sequence process-environment)))
      (setenv "TEX_SITE_EXERCISE_ALIASES" (expand-file-name "moves.json"))
      (let* ((body (concat
                    "<div id=\"plain&amp;simple\" class=\"problem\"><p><strong>Problem 1</strong></p></div>"
                    "<div id=\"tagged\" class=\"problem\"><p><strong>Problem 2</strong></p></div>"
                    "<div id=\"custom\" class=\"problem\"\n"
                    "data-progress-ids = '[\"custom\", \"earlier.tex#custom\"]'>"
                    "<p><strong>Problem 3</strong></p></div>"
                    "<div id=\"reused\" class=\"problem\"><p><strong>Problem 4</strong></p></div>"))
             (expected [["new.tex#plain&simple" "old.tex#plain&simple" "earlier.tex#plain&simple"]
                        ["2222" "new.tex#tagged" "2225" "old.tex#tagged"]
                        ["custom" "earlier.tex#custom" "first.tex#custom" "second.tex#custom" "third.tex#custom"]
                        ["2224" "old.tex#reused"]])
             (html (tex2html-test--page "new.tex" body)))
        (tex2html-test--write "new.html" html)
        (let ((tex2html-active-modules (make-hash-table :test 'equal))
              (options (make-hash-table :test 'equal)))
          (puthash "documents" ["*"] options)
          (puthash "exercises" options tex2html-active-modules)
          (should (equal (tex2html-exercises--sheet "new.html")
                         (cons expected [["plain&simple" "Problem 1"]
                                         ["tagged" "Problem 2"]
                                         ["custom" "Problem 3"]
                                         ["reused" "Problem 4"]]))))
        (should (string-search "data-progress-base-count=\"2\"" html))
        (should (string-search "tag/2227.html" html))
        (with-temp-buffer
          (insert html)
          (should (= (how-many "data-progress-ids[[:space:]]*=" (point-min) (point-max)) 4)))))))

(ert-deftest tex2html-exercise-progress-without-alias-option ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"exercises\":{\"documents\":[\"*\"]}}}")
    (tex2html-test--write "moves.json" "[[\"sheet.tex#one\",\"2222\"]]")
    (let ((process-environment (copy-sequence process-environment))
          (body (concat "<div id=\"one\" class=\"problem\"></div>"
                        "<div id=\"two\" class=\"problem\" data-progress-ids='[\"custom\"]'></div>")))
      (setenv "TEX_SITE_EXERCISE_ALIASES")
      (let ((html (tex2html-test--page "sheet.tex" body)))
        (should (string-search "data-progress-ids=\"[&quot;sheet.tex#one&quot;]\"" html))
        (should (string-search "data-progress-ids='[\"custom\"]'" html))
        (setenv "TEX_SITE_EXERCISE_ALIASES" (expand-file-name "moves.json"))
        (should (equal html (tex2html-test--page "sheet.tex" body)))))))
