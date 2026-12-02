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
