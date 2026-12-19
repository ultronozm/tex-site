;;; tex2html-test.el --- tests for tex2html.el  -*- lexical-binding: t; -*-

;; Run from engine/ with
;;
;;   emacs -Q --batch -l tex2html.el -l ../tests/ert/tex2html-test.el -f ert-run-tests-batch-and-exit
;;
;; The ERT tests use hand-written Pandoc HTML.  run-pandoc-smoke.sh
;; exercises the real Pandoc and LaTeX toolchain.

;;; Code:

(require 'ert)
(require 'tex2html)

(defun tex2html-test--numbers (&rest pairs)
  "Return a hash table of labels to numbers from the list PAIRS."
  (let ((hash (make-hash-table :test 'equal)))
    (while pairs
      (puthash (pop pairs) (pop pairs) hash))
    hash))

(defmacro tex2html-test--edit (html &rest body)
  "Run BODY in a buffer holding HTML, point at the start; return the buffer."
  (declare (indent 1))
  `(with-temp-buffer
     (insert ,html)
     (goto-char (point-min))
     ,@body
     (buffer-string)))

(ert-deftest tex2html-test-labels-of-one-display ()
  "Both labels of an align lead to it, and each row has its own number."
  (let ((html (tex2html-test--edit
                  (concat "<p><span class=\"math display\">\\[x\\]</span></p>\n"
                          "<p><span class=\"math display\">\\[\\begin{align}\n"
                          "x &amp;= 1 \\label{eq:a}\\\\\n"
                          "y &amp;= 2 \\label{eq:b}\n"
                          "\\end{align}\\]</span></p>")
                (tex2html--label-displays
                 (tex2html-test--numbers "eq:a" "2" "eq:b" "3")))))
    (should (string-search "<span id=\"eq:b\"></span><span id=\"eq:a\" class=\"math display\">" html))
    (should (string-search "\\label{eq:a}\\tag{2}" html))
    (should (string-search "\\label{eq:b}\\tag{3}" html))
    ;; the display before is not touched
    (should (string-search "<p><span class=\"math display\">\\[x\\]</span></p>" html))))

(ert-deftest tex2html-test-label-in-a-comment ()
  "A commented-out label gets neither an id nor a number."
  (let ((html (tex2html-test--edit
                  "<span class=\"math display\">\\[\n%\\label{eq:old}\nx\n\\]</span>"
                (tex2html--label-displays (tex2html-test--numbers "eq:old" "9")))))
    (should-not (string-search "id=\"eq:old\"" html))
    (should-not (string-search "\\tag" html))))

(ert-deftest tex2html-test-one-tag-per-row ()
  "Two labels on one row make one \\tag, as MathJax allows no more."
  (let ((html (tex2html-test--edit
                  (concat "<span class=\"math display\">"
                          "\\[\\begin{equation}\\label{eq:a}\\label{eq:b}x\\end{equation}\\]"
                          "</span>")
                (tex2html--label-displays
                 (tex2html-test--numbers "eq:a" "1" "eq:b" "1")))))
    (should (= 1 (with-temp-buffer
                   (insert html)
                   (how-many "\\\\tag" (point-min) (point-max)))))
    (should (string-search "<span id=\"eq:b\"></span><span id=\"eq:a\"" html))))

(ert-deftest tex2html-test-statement-numbers ()
  "A labeled statement gets LaTeX's number; the others keep pandoc's."
  (let ((html (tex2html-test--edit
                  (concat "<div id=\"lem:a\" class=\"lemma\">\n"
                          "<p><strong>Lemma 4</strong>. Text.</p>\n</div>\n"
                          "<div class=\"lemma\">\n"
                          "<p><strong>Lemma 5</strong>. No label.</p>\n</div>\n"
                          "<div id=\"sec:x\" class=\"remark\">\n"
                          "<p><strong>Remark 6</strong>. Not in the aux file.</p>\n</div>")
                (tex2html--number-statements
                 (tex2html-test--numbers "lem:a" "2.3")))))
    (should (string-search "<strong>Lemma 2.3</strong>" html))
    (should (string-search "<strong>Lemma 5</strong>" html))
    (should (string-search "<strong>Remark 6</strong>" html))))

(ert-deftest tex2html-test-proof-markup ()
  "A proof folds as a whole, and its caption may hold a link with a backslash."
  (let ((html (tex2html-test--edit
                  (concat "<html><head></head><body>\n"
                          "<div class=\"proof\">\n"
                          "<p><em>Proof of <a href=\"#eq:a\" data-reference-type=\"eqref\""
                          " data-reference=\"eq:a\">\\((9)\\)</a>.</em> First\nparagraph.</p>\n"
                          "<p>Second paragraph.</p>\n</div>\n</body></html>")
                (tex2html-postprocess-make-proof-links-toggleable))))
    (should (string-search
             (concat "<em class=\"toggle-proof\" role=\"button\" tabindex=\"0\""
                     " aria-expanded=\"true\">Proof of <a href=\"#eq:a\""
                     " data-reference-type=\"eqref\" data-reference=\"eq:a\">\\((9)\\)</a>.</em>"
                     "<span class=\"proof-rest\"> First\nparagraph.</span></p>\n"
                     "<p>Second paragraph.</p>\n</div>")
             html))
    (should (string-search ".proof.folded" html))
    (should (string-search "toggle-proof" (substring html (string-search "<script>" html))))
    (should-not (string-search "data-default-text" html))))

;; A label number with a character that XML escaping changes (here an
;; apostrophe, as LaTeX writes for K5\ensuremath{'}) used to clobber the
;; match data before the reference text was replaced.
(ert-deftest tex2html-test-reference-number-needs-escaping ()
  "A reference whose number needs XML escaping is resolved."
  (with-temp-buffer
    (insert "<p>See (<a href=\"#dfr:K5p\" data-reference-type=\"ref\""
            " data-reference=\"dfr:K5p\">[dfr:K5p]</a>).</p>")
    (let ((labels (make-hash-table :test 'equal)))
      (puthash "dfr:K5p" "K5'" labels)
      (cl-letf (((symbol-function 'tex2html--label-number)
                 (lambda (table label) (gethash label table))))
        (tex2html--fix-references labels nil))
      (should (string-search "data-reference=\"dfr:K5p\">K5&apos;</a>" (buffer-string))))))

(ert-deftest tex2html-test-postprocess ()
  "The whole post-processing, on a note with an aux file."
  (let* ((dir (make-temp-file "tex2html-test" t))
         (html-file (expand-file-name "n.html" dir)))
    (unwind-protect
        (progn
          (with-temp-file (expand-file-name "n.tex" dir)
            (insert "\\documentclass{amsart}\n"))
          (with-temp-file (expand-file-name "n.aux" dir)
            (insert "\\newlabel{sec:one}{{1}{1}{}{}{}}\n"
                    "\\newlabel{thm:a}{{2.3}{4}{}{}{}}\n"
                    "\\newlabel{eq:a}{{7}{5}{}{}{}}\n"))
          (with-temp-file html-file
            (insert "<html><head><style>x{}</style></head><body>\n"
                    "<h1 id=\"sec:one\">One</h1>\n"
                    "<div id=\"thm:a\" class=\"theorem\">\n"
                    "<p><strong>Theorem 4</strong>. See <a href=\"#eq:a\""
                    " data-reference-type=\"eqref\" data-reference=\"eq:a\">[eq:a]</a>"
                    " and <a href=\"#thm:a\" data-reference-type=\"ref\""
                    " data-reference=\"thm:a\">4</a>"
                    " <span class=\"citation\" data-cites=\"X Y\">(X 1999; Y 2000)</span>.</p>\n"
                    "</div>\n"
                    "<span class=\"math display\">\\[\\label{eq:a} e=mc^2\\]</span>\n"
                    "</body></html>"))
          (with-current-buffer (find-file-noselect html-file)
            (unwind-protect
                (progn
                  (tex2html-postprocess-html-buffer)
                  (let ((s (buffer-string)))
                    (should (string-search "§1. One" s))
                    (should (string-search "<strong>Theorem 2.3</strong>" s))
                    (should (string-search "data-reference=\"eq:a\">(7)</a>" s))
                    (should (string-search "data-reference=\"thm:a\">2.3</a>" s))
                    (should (string-search "<a href=\"#ref-X\"" s))
                    (should (string-search "<span id=\"eq:a\" class=\"math display\">" s))
                    (should (string-search "\\label{eq:a}\\tag{7}" s))))
              (set-buffer-modified-p nil)
              (kill-buffer))))
      (delete-directory dir t))))

(defmacro tex2html-test--in-content-root (&rest body)
  "Run BODY in a temporary content root."
  (declare (indent 0))
  `(let* ((dir (make-temp-file "tex2html-content" t))
          (default-directory (file-name-as-directory dir)))
     (unwind-protect (progn ,@body)
       (delete-directory dir t))))

(defun tex2html-test--write (file text)
  "Write TEXT to FILE in the test content root."
  (with-temp-file file (insert text)))

(defun tex2html-test--read (file)
  "Return the contents of FILE."
  (with-temp-buffer (insert-file-contents file) (buffer-string)))

(defun tex2html-test--page (tex body &optional aux)
  "Create and postprocess a Pandoc page for TEX with BODY and AUX."
  (let ((stem (file-name-sans-extension tex)))
    (unless (file-exists-p tex)
      (tex2html-test--write tex ""))
    (tex2html-test--write (concat stem ".aux") (or aux ""))
    (tex2html-test--write
     (concat stem ".html") (concat "<html><head><style></style></head><body>"
                                  body "</body></html>"))
    (tex2html-postprocess-file (concat stem ".html") tex)
    (tex2html-test--read (concat stem ".html"))))

(ert-deftest tex2html-test-number-unlabeled-statements ()
  "Infer only supported counters, using aux numbers as seeds and prefixes."
  (tex2html-test--in-content-root
    (let ((body (concat
                 "<h1 class=\"title\">Title</h1>\n"
                 "<div class=\"theorem\"><p><strong>Theorem 21</strong>.</p></div>\n"
                 "<div class=\"fact\"><p><strong>Fact 21</strong>.</p></div>\n"
                 "<h1 id=\"one\">One</h1>\n"
                 "<div class=\"theorem\"><p><strong>Theorem 22</strong>.</p></div>\n"
                 "<div class=\"lemma\" id=\"later\"><p><strong>Lemma 23</strong>.</p></div>\n"
                 "<h2 id=\"sub\">Subsection</h2>\n"
                 "<h1 class=\"unnumbered\">Aside</h1>\n"
                 "<div class=\"theorem unnumbered\"><p><strong>Theorem 24</strong>.</p></div>\n"
                 "<div class=\"theorem\"><p><strong>Theorem 25</strong>.</p></div>\n"
                 "<div class=\"remark\"><p><strong>Remark 26</strong>.</p></div>\n"
                 "<div class=\"note\"><p><strong>Note 26</strong>.</p></div>\n"
                 "<div class=\"detail\"><p><strong>Detail 26</strong>.</p></div>\n"
                 "<div class=\"special\"><p><strong>Special 26</strong>.</p></div>\n"
                 "<div class=\"fact\"><p><strong>Fact 22</strong>.</p></div>\n"
                 "<h1 id=\"appendix\">Appendix</h1>\n"
                 "<div class=\"lemma\"><p><strong>Lemma 27</strong>.</p></div>\n"
                 "<div id=\"missing\" class=\"lemma\"><p><strong>Lemma 28</strong>.</p></div>\n"
                 "<div class=\"theorem\"><p><strong>Theorem 28</strong>.</p></div>\n"
                 "<div class=\"fact\"><p><strong>Fact 23</strong>.</p></div>\n"
                 "<h1 id=\"no-aux-number\">Unknown section number</h1>\n"
                 "<div class=\"theorem\"><p><strong>Theorem 29</strong>.</p></div>\n"))
          (aux (concat "\\newlabel{one}{{3.2}{1}}\n"
                       "\\newlabel{later}{{3.2.7}{1}}\n"
                       "\\newlabel{sub}{{3.2.1}{1}}\n"
                       "\\newlabel{appendix}{{A}{2}}\n"))
          (declarations (concat "\\newtheorem{lemma}[theorem]{Lemma}\n"
                                "\\newtheorem{fact}{Fact}\n"
                                "\\newtheorem*{remark}{Remark}\n"
                                "% \\newtheorem{note}{Note}\n"
                                "\\newtheorem{detail}{Detail}[subsection]\n"
                                "\\newtheorem{special}{Special}\n"
                                "\\renewcommand{\\thespecial}{\\thepage.\\arabic{special}}\n")))
      (tex2html-test--write "lesson.tex" (concat "\\newtheorem{theorem}{Theorem}[section]\n"
                                                declarations))
      (tex2html-test--write "config.json" "{}")
      (let ((html (tex2html-test--page "lesson.tex" body aux)))
        (should (string-search "<strong>Theorem 21</strong>" html))
        (should (string-search "<strong>Theorem 25</strong>" html))
        (should (string-search "<strong>Lemma 3.2.7</strong>" html))
        (tex2html-test--write "config.json" "{\"html\":{\"numberUnlabeled\":false}}")
        (should (equal html (tex2html-test--page "lesson.tex" body aux))))
      (tex2html-test--write "config.json" "{\"html\":{\"numberUnlabeled\":true}}")
      (let ((html (tex2html-test--page "lesson.tex" body aux)))
        (with-temp-buffer
          (insert html)
          (goto-char (point-min))
          (dolist (heading '("Theorem 0.1" "Fact 1" "Theorem 3.2.1" "Lemma 3.2.7"
                             "Theorem 24" "Theorem 3.2.8" "Remark 26" "Note 26"
                             "Detail 26" "Special 26" "Fact 2" "Lemma A.1" "Lemma 28"
                             "Theorem A.3" "Fact 3" "Theorem 29"))
            (should (search-forward (concat "<p><strong>" heading "</strong>") nil t)))
          (should (= (how-many "data-tex-number=" (point-min) (point-max)) 1)))
        (should (string-search "data-tex-kind=\"lemma\" data-tex-number=\"3.2.7\"" html))
        (tex2html-test--write "lesson.tex" (concat "\\newtheorem{theorem}{Theorem}\n"
                                                  declarations
                                                  "\\numberwithin{theorem}{section}\n"
                                                  "\\begin{document}\n"))
        (should (equal html (tex2html-test--page "lesson.tex" body aux)))))))

(defun tex2html-test--page-config (html)
  "Read the single embedded site config in HTML."
  (let ((tag "<script type=\"application/json\" id=\"tex-site-config\">"))
    (should (string-match (concat (regexp-quote tag) "\\([^<]+\\)</script>") html))
    (should-not (string-search tag html (match-end 0)))
    (json-parse-string (match-string 1 html))))

(ert-deftest tex2html-v1-balanced-aux ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "n.aux"
     (concat "\\newlabel{first}{{{A1}}{2}{A title with {braces}}{equation.1}{}}\n"
             "\\newlabel{nested}{{{A{B}C}}{3}{Escaped \\} within braces}{}{}}\n"
             "\\newlabel{partial}{{{A}B}{1}}\n"
             "\\newlabel{empty}{{}{4}}\n"
             "\\newlabel{broken}{{B}{1}\n"
             "\\newlabel{valid}{{4}{5}}\n"))
    (let ((labels (tex2html-label-number-hash-table "n.aux")))
      (should (equal (gethash "first" labels) "A1"))
      (should (equal (gethash "nested" labels) "A{B}C"))
      (should (equal (gethash "partial" labels) "{A}B"))
      (should (equal (gethash "empty" labels) ""))
      (should-not (gethash "broken" labels))
      (should (equal (gethash "valid" labels) "4")))))

(ert-deftest tex2html-v1-mixed-display-tags-and-existing-id ()
  (let ((html (tex2html-test--edit
                  (concat "<span class=\"math display\" id=\"old\">\\[\\begin{align}\n"
                          "a&=1 \\label{one} % \\tag{old}\\\\ \\label{ghost}\n"
                          "\\begin{aligned} b&=2\\\\c&=3\\end{aligned} \\tag*{A1}\\\\\n"
                          "d&=4 \\label{two} % \\tag*{skip}\\\\\n"
                          "\\label{alias}\n"
                          "\\end{align}\\]</span>")
                (tex2html--label-displays
                 (tex2html-test--numbers "one" "1" "two" "2" "alias" "2")))))
    (should (string-search "<span id=\"one\"></span><span id=\"two\"></span><span id=\"alias\"></span>" html))
    (should (string-search "id=\"old\"" html))
    (should-not (string-search "id=\"ghost\"" html))
    ;; A separator and a tag inside the comment do not split or tag the row.
    (should-not (string-search "\\label{one}\\tag" html))
    (should (string-search "\\end{aligned} \\tag*{A1}" html))
    (should (string-search "\\label{two}\\tag{2}" html))
    (should-not (string-search "\\label{alias}" html))))

(ert-deftest tex2html-v1-aligned-and-expanded-accents ()
  (let ((html (tex2html-test--edit
                  (concat "<span class=\"math display\">\\[\\begin{aligned}"
                          "a&=1\\label{a}\\\\b&=2\\label{b}\\end{aligned}\\]</span>"
                          "<span class=\"math display\">\\[\\begin{aligned}"
                          "x&=1\\\\y&=2\\end{aligned}\\]</span>"
                          "<span class=\"math display\">\\[\\begin{equation}"
                          "\\left\\{\\begin{aligned}x&=1\\\\y&=2\\end{aligned}\\right."
                          "\\label{nested}\\end{equation}\\]</span>"
                          "<span class=\"math inline\">\\(\\bar\\mathbb{F}_{2}"
                          "+\\widehat \\boldsymbol{x_{0}}+\\mathop{g}_{h}\\)</span>"
                          "<code>\\bar\\mathbb{F}</code>")
                (tex2html--label-displays (tex2html-test--numbers "a" "1" "b" "2" "nested" "3"))
                (tex2html--fix-math))))
    (should (string-search "\\begin{align}a&=1\\label{a}\\tag{1}\\\\b&=2\\label{b}\\tag{2}\\end{align}" html))
    (should (string-search "\\begin{aligned}x&=1\\\\y&=2\\end{aligned}\\]" html))
    (should (string-search "\\end{aligned}\\right.\\label{nested}\\tag{3}\\end{equation}" html))
    (should (string-search "\\bar{\\mathbb{F}}_{2}+\\widehat {\\boldsymbol{x_{0}}}+{\\mathop{g}}_{h}" html))
    (should (string-search "<code>\\bar\\mathbb{F}</code>" html))))

(ert-deftest tex2html-v1-mathjax-macros ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "n.tex"
     (concat "% \\newcommand{\\commented}{wrong}\n"
             "\\newcommand{\\F}{\\mathbb{F}}\n"
             "\\renewcommand{\\F}{\\mathbb{Q}}\n"
             "\\providecommand{\\F}{wrong}\n"
             "\\providecommand{\\X}{ok}\n"
             "\\newcommand{\\foo}[2][z]{{#1}_{#2}}\n"
             "\\DeclareMathOperator*{\\dist}{dist}\n"
             "\\def\\D{d} \\def\\raw{</script>}\n"
             "\\def\\arg#1{#1}\n"
             "\\renewcommand{\\thesection}{wrong}\n"
             "\\begin{document}\\newcommand{\\after}{wrong}"))
    (let ((macros (tex2html-mathjax-macros "n.tex")))
      (should (equal (cdr (assoc "F" macros)) "\\mathbb{Q}"))
      (should (equal (cdr (assoc "X" macros)) "ok"))
      (should (equal (cdr (assoc "foo" macros)) ["{#1}_{#2}" 2 "z"]))
      (should (equal (cdr (assoc "dist" macros)) "\\operatorname*{dist}"))
      (should (equal (cdr (assoc "D" macros)) "d"))
      (dolist (name '("commented" "arg" "thesection" "after"))
        (should-not (assoc name macros))))
    (let ((html (tex2html-test--edit
                    "<head><script defer src=\"https://example.test/MathJax/tex-chtml.js\"></script></head>"
                  (tex2html-add-mathjax-macros "n.tex")
                  (tex2html-add-mathjax-macros "n.tex"))))
      (should (< (string-search "window.MathJax" html) (string-search "src=" html)))
      (should (string-search "\"raw\":\"\\u003c/script>\"" html))
      (should (= 1 (with-temp-buffer
                     (insert html)
                     (how-many "window.MathJax" (point-min) (point-max))))))))

(ert-deftest tex2html-v1-external-references-and-toc ()
  (tex2html-test--in-content-root
    (tex2html-test--write "n.tex" "\\externaldocument[x-]{sibling}\n")
    (tex2html-test--write "sibling.aux" "\\newlabel{eq:a}{{{A1}}{1}{}{}{}}\n")
    (let ((html (tex2html-test--page
                 "n.tex"
                 (concat "<nav><a href=\"#section\" id=\"toc-section\">Old text</a></nav>"
                         "<h1 class=\"heading\" id=\"section\">Title <em>text</em>"
                         " <a href=\"#link\">Link</a></h1>"
                         "<a href=\"#x-eq:a\" data-reference-type=\"eqref\""
                         " data-reference=\"x-eq:a\">?</a>"
                         "<a href=\"sibling.pdf\">Sibling</a>")
                 "\\newlabel{section}{{2}{1}}\n")))
      (should (string-search "href=\"sibling.html#eq:a\" data-reference-type=\"eqref\" data-reference=\"x-eq:a\">(A1)</a>" html))
      (should (string-search "href=\"sibling.html\">Sibling</a>" html))
      (should (string-search "id=\"section\">§2. Title <em>text</em> <a href=\"#link\">Link</a></h1>" html))
      (should (string-search "id=\"toc-section\">§2. Title <em>text</em> Link</a>" html)))))

(ert-deftest tex2html-v1-heading-label-in-layout-environment ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"stable-tags\":{}}}")
    (tex2html-test--write "tags.tsv" "2222\tn\tsec:back\n")
    (let ((html (tex2html-test--page
                 "n.tex"
                 (concat "<a href=\"#sec:back\" id=\"toc-sec:back\">Looking back</a>"
                         "<section id=\"sec:back\" class=\"samepage\">\n"
                         "<h1>Looking back</h1>\n<p>Text.</p></section>"
                         "<div class=\"minipage\" id='a&amp;b'><h2 class=\"sub\">More</h2></div>")
                 "\\newlabel{sec:back}{{3}{1}}\n\\newlabel{a&b}{{3.1}{1}}\n")))
      (should (string-search "id=\"toc-sec:back\">§3. Looking back</a>" html))
      (should (string-search (concat "<section class=\"samepage\">\n"
                                     "<h1 id=\"sec:back\">§3. Looking back <a class=\"stable-tag\"")
                             html))
      (should (string-search (concat "<div class=\"minipage\">"
                                     "<h2 class=\"sub\" id='a&amp;b'>§3.1. More</h2>")
                             html)))))

(ert-deftest tex2html-v1-leave-unrelated-wrapper-ids-alone ()
  (tex2html-test--in-content-root
    (let* ((body (concat "<section id=\"auto\" class=\"samepage\"><h1>Auto</h1></section>"
                         "<div id=\"box\" class=\"center\"><h2 id=\"own\">Title</h2></div>"
                         "<div id=\"left\" class=\"flushleft\"><p>Text.</p><h2>Later</h2></div>"
                         "<section id=\"lem\" class=\"lemma\"><h2>Lemma</h2></section>"
                         "<div id=\"note\" class=\"center\" role=\"note\"><h2>Note</h2></div>"))
           (html (tex2html-test--page "n.tex" body
                                      (concat "\\newlabel{box}{{1}{1}}\n\\newlabel{left}{{2}{1}}\n"
                                              "\\newlabel{lem}{{3}{1}}\n\\newlabel{note}{{4}{1}}\n"))))
      (should (string-search body html)))))

(ert-deftest tex2html-v1-bibliography ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "n.tex"
     (concat "\\begin{thebibliography}{99}\n"
             "% \\bibitem{commented} Ignore\n"
             "\\bibitem[Key]{first} First line.\n\nNext paragraph.\n"
             "\\bibitem{second} Last item.\n"
             "\\end{thebibliography}"))
    (cl-letf (((symbol-function 'tex2html--render-bib-entry)
               (lambda (tex) (concat "<p>" (replace-regexp-in-string "\n\n" "</p><p>" tex) "</p>"))))
      (let ((html (tex2html-test--edit
                      (concat "<p><span class=\"citation\" data-cites=\"first second\">"
                              "(<strong>first?</strong>, Ch. 4; <strong>second?</strong>)</span>"
                              " <span class=\"citation\" data-cites=\"missing\">"
                              "(<strong>missing?</strong>)</span></p>"
                              "<div class=\"thebibliography\"><p>Merged.</p></div>")
                    (tex2html--fix-bibliography "n.tex"))))
        (should (string-search "[<a href=\"#ref-first\">Key</a>, Ch. 4; <a href=\"#ref-second\">1</a>]" html))
        (should (string-search "id=\"ref-first\">\n<p><span class=\"bib-label\">[Key]</span> First line.</p><p>Next paragraph.</p>" html))
        (should (string-search "id=\"ref-second\">\n<p><span class=\"bib-label\">[1]</span> Last item.</p>" html))
        (should (string-search "(<strong>missing?</strong>)" html))
        (should-not (string-search "Merged." html))
        (should-not (string-search "ref-commented" html))))))

(ert-deftest tex2html-v1-annotations-and-module-gating ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "config.json"
     (concat "{\"site\":{\"githubRepository\":\"owner/repository\"},"
             "\"modules\":{\"exercises\":{\"documents\":[\"lesson-[12]?.tex\"],"
             "\"other\":{},\"empty\":[],\"text\":\"</script>\"},\"missing\":{}}}"))
    (let* ((body (concat "<div class=\"problem\" id=\"p&amp;q\"><p><strong>Problem 5</strong>.</p></div>"
                         "<div id=\"no-number\" class=\"exercise\"><p><strong>Exercise</strong>.</p></div>"
                         "<div id=\"custom\" class=\"result\"><p><strong>Result 4</strong>.</p></div>"
                         "<div class=\"irrelevant\" id=\"unrelated\"><p><strong>Headline 5</strong>.</p></div>"))
           (aux (concat "\\newlabel{p&q}{{2.3}{1}}\n"
                        "\\newlabel{custom}{{A.4}{1}}\n"
                        "\\newlabel{unrelated}{{8}{1}}\n")))
      (tex2html-test--write "lesson-1a.tex" "\\newtheorem{result}{Result}")
      (let* ((active (tex2html-test--page "lesson-1a.tex" body aux))
             (inactive (tex2html-test--page "Lesson-1a.tex" body aux))
             (config (tex2html-test--page-config active))
             (options (gethash "exercises" (gethash "modules" config))))
        (should (string-search "<meta name=\"tex-site:source\" content=\"lesson-1a.tex\">" active))
        (should (string-search "data-tex-kind=\"problem\" data-tex-number=\"2.3\"" active))
        (should (string-search "<strong>Problem 2.3</strong>" active))
        (should (string-search "id=\"no-number\" class=\"exercise\" data-tex-kind=\"exercise\" data-progress-ids=" active))
        (should (string-search "data-tex-kind=\"result\" data-tex-number=\"A.4\"" active))
        (should (string-search "id=\"unrelated\"><p><strong>Headline 5</strong>" active))
        (should (string-search "data-progress-ids=\"[&quot;lesson-1a.tex#p&amp;q&quot;]\"" active))
        (should (string-search "src=\"tex-site/exercises/exercises.js\" defer" active))
        (should (string-search "href=\"tex-site/exercises/exercises.css\"" active))
        (should-not (string-search "tex-site/exercises/" inactive))
        (should-not (string-search "data-progress-ids" inactive))
        (should (equal (gethash "id" (gethash "site" config)) "repository"))
        (should (= (hash-table-count (gethash "modules" config)) 1))
        (should (equal (gethash "documents" options) ["lesson-[12]?.tex"]))
        (should (equal (gethash "empty" options) []))
        (should (hash-table-p (gethash "other" options)))
        (should (equal (gethash "text" options) "</script>"))
        (should (zerop (hash-table-count (gethash "modules" (tex2html-test--page-config inactive)))))))
    (dolist (options '("{}" "{\"documents\":[]}" "{\"documents\":[\"path/*.tex\"]}"))
      (tex2html-test--write "config.json" (concat "{\"modules\":{\"exercises\":" options "}}"))
      (let ((html (tex2html-test--page "ordinary.tex" "<div id=\"p\" class=\"problem\"></div>")))
        (should-not (string-search "tex-site/exercises/" html))
        (should-not (string-search "data-progress-ids" html))))))

(ert-deftest tex2html-exercises-resolves-feature-exclusions-by-tex-basename ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "config.json"
     (concat "{\"modules\":{\"exercises\":{\"documents\":[\"*\"],"
             "\"readingCards\":{\"exclude\":[\"overview-[12]?.tex\"]},"
             "\"hints\":{\"exclude\":[\"overview-1?.tex\"]}}}}"))
    (let ((cards-marker "name=\"tex-site:exercises-no-reading-cards\"")
          (hints-marker "name=\"tex-site:exercises-no-hints\"")
          (excluded (tex2html-test--page "overview-1a.tex" ""))
          (cards-only (tex2html-test--page "overview-2a.tex" ""))
          (included (tex2html-test--page "Overview-1a.tex" "")))
      (should (string-search cards-marker excluded))
      (should (string-search hints-marker excluded))
      (should (string-search cards-marker cards-only))
      (should-not (string-search hints-marker cards-only))
      (should-not (string-search cards-marker included))
      (should-not (string-search hints-marker included)))))

(ert-deftest tex2html-v1-site-hooks-and-exercise-overrides ()
  (tex2html-test--in-content-root
    (tex2html-test--write
     "config.json"
     (concat "{\"site\":{\"id\":\"explicit\",\"title\":\"Ignored\","
             "\"commentsScript\":\"<script>window.siteSnippet = true;</script>\"},"
             "\"build\":{\"elisp\":[\"local.el\"]},"
             "\"modules\":{\"exercises\":{\"documents\":[\"*\"],\"environments\":[\"lemma\"]}}}"))
    (tex2html-test--write
     "local.el"
     (concat ";;; -*- lexical-binding: t; -*-\n"
             "(add-hook 'tex2html-postprocess-html-functions\n"
             "          (lambda (aux)\n"
             "            (unless (and (equal tex2html-source-file \"n.tex\")\n"
             "                         (equal (tex2html-config-get '(\"site\" \"id\")) \"explicit\")\n"
             "                         (equal (gethash \"a\" (tex2html-label-number-hash-table aux)) \"2\"))\n"
             "              (error \"Unexpected site hook context\"))\n"
             "            (goto-char (point-min))\n"
             "            (when (search-forward \"tex-site-config\" nil t) (error \"Assets injected early\"))\n"
             "            (search-forward \"data-tex-number=\\\"2\\\"\")\n"
             "            (insert \" data-progress-ids=\\\"[&quot;custom&quot;]\\\"\")\n"
             "            (tex2html-insert-head (concat \"<!-- hook read \" aux \" -->\"))))\n"))
    (let ((warnings nil)
          (body (concat "<div id=\"a\" class=\"lemma\"><p><strong>Lemma 1</strong>.</p></div>"
                        "<div id=\"b\" class=\"lemma\"></div>"
                        "<div id=\"c\" class=\"exercise\"></div>"
                        "<div class=\"lemma\">Unlabeled</div>")))
      (cl-letf (((symbol-function 'message)
                 (lambda (format &rest args) (push (apply #'format format args) warnings))))
        (let* ((html (tex2html-test--page "n.tex" body "\\newlabel{a}{{2}{1}}\n"))
               (config (tex2html-test--page-config html)))
          (should (string-search "<!-- hook read n.aux -->" html))
          (should (string-search "data-progress-ids=\"[&quot;custom&quot;]\"" html))
          (should-not (string-search "n.tex#a" html))
          (should (string-search "n.tex#b" html))
          (should-not (string-search "n.tex#c" html))
          (should (string-search "window.siteSnippet = true;" html))
          (should (equal (gethash "id" (gethash "site" config)) "explicit"))
          (should (seq-some (lambda (warning) (string-search "unlabeled lemma" warning)) warnings)))))
    ;; Repeated conversions in one Emacs process must not retain site or module hooks.
    (delete-file "config.json")
    (let ((html (tex2html-test--page "no&config.tex" "<div id=\"a\" class=\"lemma\"></div>")))
      (should-not (string-search "hook read" html))
      (should-not (string-search "progress-ids" html))
      (should (string-search "content=\"no&amp;config.tex\"" html))
      (should (string-search "href=\"no%26config.pdf\"" html))
      (should (equal (gethash "id" (gethash "site" (tex2html-test--page-config html))) "tex-site")))))

(ert-deftest tex2html-v1-duplicate-progress-ids ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"exercises\":{\"documents\":[\"*\"]}}}")
    (dolist (second '("<div id=\"a\" class=\"exercise\"></div>"
                      "<div id=\"b\" class=\"exercise\" data-progress-ids=\"[&quot;n.tex#a&quot;]\"></div>"))
      (let ((err (should-error
                  (tex2html-test--page "n.tex" (concat "<div id=\"a\" class=\"problem\"></div>" second)))))
        (should (string-search "Duplicate progress ID n.tex#a" (error-message-string err)))))))

(ert-deftest tex2html-v1-module-without-required-document-list ()
  (tex2html-test--in-content-root
    (let ((tex2html-modules-directory (expand-file-name "modules")))
      (make-directory "modules/generic" t)
      (tex2html-test--write
       "modules/generic/module.json"
       "{\"name\":\"generic\",\"assets\":[\"generic.css\"],\"requiresDocuments\":false}")
      (tex2html-test--write
       "config.json"
       "{\"site\":{\"title\":\" A small site! \"},\"modules\":{\"generic\":{}}}")
      (let* ((html (tex2html-test--page "n.tex" ""))
             (config (tex2html-test--page-config html)))
        (should (string-search "href=\"tex-site/generic/generic.css\"" html))
        (should (hash-table-p (gethash "generic" (gethash "modules" config))))
        (should (equal (gethash "id" (gethash "site" config)) "a-small-site"))))))

(ert-deftest tex2html-v1-site-assets-follow-module-assets ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json"
                         (concat "{\"site\":{\"assets\":[\"assets/a & b.css\",\"assets/main.js\"]},"
                                 "\"modules\":{\"reference-previews\":{\"documents\":[\"active.tex\"]}}}"))
    (dolist (name '("active.tex" "inactive.tex"))
      (let* ((html (tex2html-test--page name ""))
             (module (string-search "tex-site/reference-previews/reference-preview.js" html))
             (css (string-search "<link rel=\"stylesheet\" href=\"assets/a%20%26%20b.css\">" html))
             (js (string-search "<script src=\"assets/main.js\" defer></script>" html)))
        (should (< css js (string-search "</head>" html)))
        (if (equal name "active.tex")
            (should (< module css))
          (should-not module))))))

(ert-deftest tex2html-area-title-and-preview-share-the-standalone-number ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json"
      "{\"modules\":{\"chapters\":{\"output\":\"numbers.tex\"},\"reference-previews\":{}}}")
    (tex2html-test--write "numbers.tex" "\\chapters@set{note}{TEN S1}% note\n")
    (let ((body "<h1 class=\"title\">Results</h1><h1 id=\"s\">Main</h1>")
          (aux "\\newlabel{chap}{{TEN S1}{1}}\n\\newlabel{s}{{TEN S1.2}{1}}\n"))
      (with-temp-buffer
        (insert (tex2html-test--page "note.tex" body aux))
        (should (= 1 (how-many "tex-site:chapter" (point-min) (point-max))))
        (should (string-search "TEN S1. Results" (buffer-string)))
        (should (string-search "§TEN S1.2. Main" (buffer-string))))
      (should-not (string-search "TEN S1" (tex2html-test--page "other.tex" body))))))

(ert-deftest tex2html-area-numbers-drop-the-referring-sheets-own-code ()
  "Print area numbers as LaTeX does in the sheet that refers to them."
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"reference-previews\":{}}}")
    (tex2html-test--write "note.tex" (concat "\\externaldocument[s-]{same}\n"
                                             "\\externaldocument[o-]{other}\n"))
    (dolist (sibling '(("same" "ERH" "2") ("other" "TEN" "S1")))
      (pcase-let ((`(,stem ,code ,number) sibling))
        (tex2html-test--write
         (concat stem ".aux")
         (format (concat "\\providecommand\\chapters@@inarea[1]{}\\chapters@@inarea{%s}\n"
                         "\\newlabel{chap}{{\\csname chapters@@number\\endcsname {%s} {%s}}{1}{}{chap.1}{}}\n"
                         "\\newlabel{pr}{{\\csname chapters@@number\\endcsname {%s} {%s}.1.2}{1}{}{problem.1}{}}\n")
                 code code number code number))))
    (let* ((aux (concat "\\providecommand\\chapters@@inarea[1]{}\\chapters@@inarea{ERH}\n"
                        "\\newlabel{chap}{{\\csname chapters@@number\\endcsname {ERH} {7}}{1}{}{chap.1}{}}\n"
                        "\\newlabel{sec}{{\\protect \\csname chapters@@number\\endcsname {ERH} {7}.1}{1}{Start}{section.1}{}}\n"
                        "\\newlabel{pr}{{\\csname chapters@@number\\endcsname {ERH} {7}.1.1}{1}{}{problem.1.1}{}}\n"
                        ;; The form that tex-site 1.12.0 wrote.
                        "\\newlabel{eq}{{\\chapters@@number {ERH}{7}.1.1}{1}{}{equation.1.1}{}}\n"))
           (refs (mapconcat
                  (lambda (label)
                    (format "<a href=\"#%s\" data-reference-type=\"%s\" data-reference=\"%s\">[%s]</a>"
                            label (if (equal label "eq") "eqref" "ref") label label))
                  '("chap" "sec" "pr" "eq" "s-chap" "s-pr" "o-chap" "o-pr") " "))
           (body (concat "<h1 id=\"sec\">Start</h1>"
                         "<div class=\"problem\" id=\"pr\"><p><strong>Problem 1</strong>.</p></div>"
                         "<p>" refs "</p>"))
           (html (tex2html-test--page "note.tex" body aux)))
      (dolist (text '("<meta name=\"tex-site:chapter\" content=\"ERH 7\">"
                      "<h1 id=\"sec\">§7.1. Start</h1>"
                      "data-tex-number=\"7.1.1\"><p><strong>Problem 7.1.1</strong>"
                      ">ERH 7</a> " ">7.1</a> " ">7.1.1</a> " ">(7.1.1)</a> "
                      "data-reference=\"s-chap\">ERH 2</a>" "data-reference=\"s-pr\">2.1.2</a>"
                      "data-reference=\"o-chap\">TEN S1</a>" "data-reference=\"o-pr\">TEN S1.1.2</a>"))
        (should (string-search text html)))
      (should-not (string-search "chapters@@" html))
      ;; Without a recorded area, as outside any sheet, every number keeps its code.
      (should (equal (gethash "pr" (tex2html-label-number-hash-table "note.aux")) "ERH 7.1.1"))
      (should (equal (gethash "pr" (let ((tex2html--label-area "TEN"))
                                     (tex2html-label-number-hash-table "other.aux")))
                     "S1.1.2")))))

(ert-deftest tex2html-area-title-keeps-existing-labels ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json" "{\"modules\":{\"chapters\":{}}}")
    (tex2html-test--write "chapters.tex" "\\chapters@set{note}{TEN S1}% note\n")
    (tex2html-test--write "note.tex" "")
    (tex2html-test--write "note.aux" "")
    (tex2html-test--write "note.html"
      (concat "<html><head><title>TEN S1. Results</title><style></style></head>"
              "<body><h1 class=\"title\">Chapter TEN S1. Results</h1></body></html>"))
    (tex2html-postprocess-file "note.html" "note.tex")
    (let ((page (tex2html-test--read "note.html")))
      (should (string-search "<title>TEN S1. Results</title>" page))
      (should (string-search "<h1 class=\"title\">Chapter TEN S1. Results</h1>" page)))))

(ert-deftest tex2html-routes-discussions-by-the-first-matching-basename ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json"
      (concat "{\"modules\":{\"comments\":{\"repo\":\"a/new\",\"overrides\":["
              "{\"documents\":[\"old-*.tex\"],\"repo\":\"b/old\",\"pageTerm\":\"old/{stem}\"},"
              "{\"documents\":[\"old-a.tex\"],\"repo\":\"later/match\"}]},"
              "\"exercises\":{\"documents\":[\"*\"],\"shared\":{\"repo\":\"a/new\",\"overrides\":["
              "{\"documents\":[\"old-?.tex\"],\"repo\":\"c/old\",\"termPrefix\":\"old\"}]}}}}"))
    (dolist (name '("old-a.tex" "Old-a.tex"))
      (let* ((old (equal name "old-a.tex"))
             (modules (gethash "modules" (tex2html-test--page-config (tex2html-test--page name ""))))
             (comments (gethash "comments" modules))
             (shared (gethash "shared" (gethash "exercises" modules))))
        (should (equal (gethash "repo" comments) (if old "b/old" "a/new")))
        (should (equal (gethash "repo" shared) (if old "c/old" "a/new")))
        (should (equal (gethash "pageTerm" comments) (and old "old/{stem}")))
        (should (equal (gethash "termPrefix" shared) (and old "old")))
        (should-not (gethash "overrides" comments))
        (should-not (gethash "overrides" shared))))))

(ert-deftest tex2html-reference-previews-publish-the-aux-chapter-number ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json"
                          "{\"modules\":{\"reference-previews\":{\"documents\":[\"chapter.tex\"]}}}")
    (let ((aux "\\newlabel{chap}{{A1}{}{Title}{section.1}{}}\n"))
      (should (string-search "<meta name=\"tex-site:chapter\" content=\"A1\">"
                             (tex2html-test--page "chapter.tex" "" aux)))
      (should-not (string-search "tex-site:chapter"
                                 (tex2html-test--page "other.tex" "" aux))))))

(ert-deftest tex2html-v1-index-git-history-uses-literal-filenames ()
  (tex2html-test--in-content-root
    (let ((name "note [v1].org")
          (process-environment (copy-sequence process-environment)))
      (should (zerop (call-process "git" nil nil nil "init" "-q")))
      (setenv "GIT_AUTHOR_DATE" "2026-03-04T05:06:07+00:00")
      (tex2html-test--write name "#+TITLE: Local note\n")
      (should (zerop (call-process "git" nil nil nil "add" "--" name)))
      (should (zerop (call-process "git" nil nil nil
                                   "-c" "user.name=tex-site tests"
                                   "-c" "user.email=test@example.invalid"
                                   "-c" "commit.gpgsign=false" "commit" "-qm" "Add note")))
      (let ((entry (tex2html--listing-entry name "org")))
        (should (equal (alist-get 'dateCreated entry) "2026-03-04 05:06:07"))
        (should (equal (alist-get 'dateModified entry) "2026-03-04 05:06:07"))))))

(ert-deftest tex2html-v1-link-check-report ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "n.tex"
                         "\\externaldocument[x-]{sibling}\n\\ref{x-a} \\ref{missing}\n")
    (tex2html-test--write "n.aux" "")
    (tex2html-test--write "sibling.tex" "")
    (tex2html-test--write "sibling.aux" "\\newlabel{a}{{{A1}}{1}{}{}{}}\n")
    (should (zerop (call-process "git" nil nil nil "add" "n.tex" "sibling.tex")))
    (should (= (tex2html-check-links) 1))
    (let ((report (tex2html-test--read "link-check-report.md")))
      (should (string-search "n.tex:2: dangling \\ref{missing}" report))
      (should-not (string-search "x-a" report)))))

(ert-deftest tex2html-index-assets-are-opt-in ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "index.org" "#+TITLE: Local index\n")
    (tex2html-test--write "config.json" "{\"modules\":{\"reference-previews\":{}}}")
    (tex2html-make-index)
    (let ((html (tex2html-test--read "index.html")))
      (should-not (string-search "tex-site-config" html))
      (should-not (string-search "reference-preview.js" html)))
    (let ((tex2html-modules-directory
           (expand-file-name "../tests/fixtures/index-modules" tex2html-engine-directory)))
      (tex2html-test--write
       "config.json"
       (concat "{\"site\":{\"id\":\"index-demo\"},"
               "\"modules\":{\"demo\":{\"documents\":[\"note.tex\"],\"mode\":\"reading\"}}}"))
      (tex2html-make-index)
      (let* ((html (tex2html-test--read "index.html"))
             (config (tex2html-test--page-config html))
             (modules (gethash "modules" config))
             (options (gethash "demo" modules)))
        (should (equal (gethash "id" (gethash "site" config)) "index-demo"))
        (should (= (hash-table-count modules) 1))
        (should (equal (gethash "documents" options) ["note.tex"]))
        (should (equal (gethash "mode" options) "reading"))
        (should (< (string-search "id=\"tex-site-config\"" html)
                   (string-search "<link rel=\"stylesheet\" href=\"tex-site/demo/read.css\">" html)
                   (string-search
                    "<script src=\"tex-site/demo/assets/read%20more.js\" defer></script>" html)
                   (string-search "</head>" html))))
      (tex2html-test--write "config.json" "{}")
      (tex2html-make-index)
      (should-not (string-search "tex-site-config" (tex2html-test--read "index.html"))))))

(ert-deftest tex2html-org-note-book-macros-override-included-fallbacks ()
  (tex2html-test--in-content-root
    (let ((source "#+INCLUDE: \"fallback.org\"\n\n{{{book-link-notes}}}\n"))
      (tex2html-test--write "guide.org" source)
      (tex2html-test--write "fallback.org" "#+MACRO: book-link-notes offline\n")
      (tex2html-test--write "generated.org" "#+MACRO: book-link-notes [[file:notes.pdf][Notes]]\n")
      (tex2html-convert-org-file "guide.org" nil nil (expand-file-name "generated.org"))
      (should (string-search "href=\"notes.pdf\">Notes</a>" (tex2html-test--read "guide.html")))
      (should (equal source (tex2html-test--read "guide.org")))
      (tex2html-convert-org-file "guide.org")
      (should (string-search "offline" (tex2html-test--read "guide.html"))))))

(ert-deftest tex2html-v1-index-and-org-from-content-root ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "note.org" "#+TITLE: Local note\n\n* Section\nHello\n")
    (should (zerop (call-process "git" nil nil nil "add" "note.org")))
    (tex2html-convert-org-file "note.org")
    (let ((html (tex2html-test--read "note.html")))
      (should (string-search "Local note" html))
      (should (string-search "href=\"tex.css\"" html))
      (should (string-search "href=\"note.org\"" html)))
    (tex2html-make-index)
    (should (string-search "myTable" (tex2html-test--read "index.html")))
    (should-not (file-exists-p "index.org"))
    (tex2html-test--write "index.org" "#+TITLE: Local index\n\n[[tex-html:note]]\n")
    (tex2html-test--write "config.json" "{\"build\":{\"elisp\":[\"site.el\"]}}")
    (tex2html-test--write "site.el"
                         (concat ";;; -*- lexical-binding: t; -*-\n"
                                 "(setq tex2html-index-export-options '(:author \"Local author\"))\n"))
    (tex2html-make-index)
    (let ((html (tex2html-test--read "index.html")))
      (should (string-search "Local index" html))
      (should (string-search "Local author" html))
      (should (string-search "href=\"note.html\">Local note</a>" html))
      (should (string-search "href=\"tex.css\"" html)))
    (should (string-search "\"source\":\"note.org\"" (tex2html-test--read "listing.json")))))

(ert-deftest tex2html-v1-shell-escape-is-explicit ()
  (tex2html-test--in-content-root
    (let ((process-environment (copy-sequence process-environment))
          (compile (expand-file-name "compile.sh" tex2html-engine-directory)))
      (tex2html-test--write
       "latexmk" "#!/bin/bash\nprintf '%s\\n' \"$@\" > latexmk-args\n")
      (set-file-modes "latexmk" #o700)
      (setenv "PATH" (concat default-directory path-separator (getenv "PATH")))
      (dolist (value '(nil "false" "true" "\"true\""))
        (when value
          (tex2html-test--write "config.json" (concat "{\"latex\":{\"shellEscape\":" value "}}")))
        (should (zerop (call-process compile nil nil nil "n.tex")))
        (should (equal (tex2html-test--read "latexmk-args")
                       (concat "-pdf\n-view=none\n-gg\n"
                               (when (equal value "true") "-shell-escape\n")
                               "n.tex\n")))))))

(provide 'tex2html-test)
;;; tex2html-test.el ends here

(ert-deftest tex2html-exercises-index-reads-aliases-from-built-sheets ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "config.json"
                          "{\"site\":{\"id\":\"parity\",\"title\":\"Parity\"},\"modules\":{\"exercises\":{\"documents\":[\"sheet*.tex\"]}}}")
    (tex2html-test--write "sheet one.tex" "\\title{Parity}")
    (tex2html-test--write "other.tex" "\\title{Other}")
    (should (zerop (call-process "git" nil nil nil "add" "--" "sheet one.tex" "other.tex")))
    (tex2html-test--write "index.org"
                          (concat "#+TITLE: Index\n"
                                  "- [[file:sheet one.html][One]]\n"
                                  "- Two links [[file:sheet one.html][Two]] [[file:other.html][Other]]\n\n"
                                  "[[file:sheet one.html][Three]]\n"))
    (dolist (source '("sheet one" "other"))
      (tex2html-test--write
       (concat source ".html")
       (concat "<meta name=\"tex-site:source\" content=\"" source ".tex\">"
               "<div class=\"exercise\" data-progress-ids=\"[&quot;ABCD&quot;,&quot;old&quot;]\" id=\"ex:sum\">"
               "<a class=\"stable-tag\">ABCD</a><p><strong>Exercise 2 &amp; a remark.</strong></p></div>")))
    (tex2html-make-index)
    (let* ((html (tex2html-test--read "index.html"))
           (config (tex2html-test--page-config html))
           (listing (json-parse-string (tex2html-test--read "listing.json")))
           (sheet (seq-find (lambda (item) (equal (gethash "source" item) "sheet one.tex"))
                            listing)))
      (should (equal (gethash "title" (gethash "site" config)) "Parity"))
      (should (equal (gethash "sheetProgress" sheet) [["ABCD" "old"]]))
      (should (equal (gethash "sheetProblems" sheet) [["ex:sum" "Exercise 2 & a remark."]]))
      (with-temp-buffer
        (insert html)
        (goto-char (point-min))
        (should (= (how-many "data-sheet-progress=\"" (point-min) (point-max)) 3))
        (should-not (re-search-forward "<a href=\"other.html\"[^>]*data-sheet-progress" nil t))
        (should (re-search-forward "data-sheet-progress=\"\\[\\[&quot;ABCD&quot;,&quot;old&quot;\\]\\]\"" nil t))))))

(ert-deftest tex2html-exercises-org-progress-page-needs-no-index-or-panel ()
  (tex2html-test--in-content-root
    (tex2html-test--write "config.json"
      (concat "{\"modules\":{\"exercises\":{\"documents\":[\"*.tex\"],"
              "\"reviewLabels\":[\"review\"],\"progressPages\":[\"goal*.org\"]}}}"))
    (tex2html-test--write "sheet.html"
      (concat "<meta name=\"tex-site:source\" content=\"sheet.tex\">"
              "<div id=\"review\" data-progress-ids=\"[&quot;TAG&quot;]\">"
              "<p><strong>Problem TEN 2.1</strong></p></div>"))
    (dolist (stem '("goal" "other"))
      (tex2html-test--write (concat stem ".org") "- [[file:sheet.html][TEN 2. Sheet]]\n")
      (tex2html-convert-org-file (expand-file-name (concat stem ".org"))))
    (let* ((html (tex2html-test--read "goal.html"))
           (options (gethash "exercises" (gethash "modules" (tex2html-test--page-config html)))))
      (should (string-search "data-sheet-progress" html))
      (should (string-search "tex-site:review-problems" html))
      (should (string-search "tex-site/exercises/exercises.js" html))
      (should (string-search "\"indexPanel\":false" html))
      (should (equal (gethash "documents" options) ["*.tex"]))
      (should-not (string-search "tex-site/exercises/" (tex2html-test--read "other.html"))))))

(ert-deftest tex2html-exercises-index-selects-chapter-and-explicit-links ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "config.json"
      "{\"site\":{\"id\":\"parity\"},\"modules\":{\"chapters\":{},\"exercises\":{\"documents\":[\"*\"],\"indexLinks\":\"chapters\"}}}")
    (dolist (name '("one" "two" "overview" "other"))
      (tex2html-test--write (concat name ".tex") (concat "\\title{" name "}"))
      (tex2html-test--write (concat name ".html")
        (concat "<meta name=\"tex-site:source\" content=\"" name ".tex\">"
                "<div id=\"ex:sum\" class=\"exercise\" data-progress-ids=\"[&quot;id&quot;]\">"
                "<p><strong>Exercise 1.</strong></p></div>")))
    (should (zerop (call-process "git" nil nil nil "add" "--" "one.tex" "two.tex"
                                "overview.tex" "other.tex")))
    (tex2html-test--write "index.org"
      (concat "#+TITLE: Index\n#+INCLUDE: \"reading.org\"\n\n"
              "[[file:one.html][Inline]]\n\n"
              "#+ATTR_HTML: :class tex-site-exercises-index-link\n"
              "[[file:overview.html][Overview]] · [[file:one.html][Other inline]]\n"))
    (tex2html-test--write "reading.org"
      (concat "- *Start at [[file:one.html][First]]* and [[file:two.html][Inline in item]]\n"
              "  - [[file:two.html][Nested]]\n"
              "- [[https://example.test/][External]] then [[file:one.html][After external]]\n"
              "- [[file:one.html#ex:sum][Reference to exercise]]\n"
              "- [[file:other.html][Outside chapter collection]]\n"))
    (let ((process-environment (copy-sequence process-environment)))
      (setenv "TEX_SITE_EXERCISE_CHAPTER_PAGES" "[\"one.html\",\"two.html\"]")
      (tex2html-make-index))
    (with-temp-buffer
      (insert-file-contents "index.html")
      (goto-char (point-min))
      (let (annotated)
        (while (re-search-forward "<a [^>]+data-sheet-progress=[^>]+>\\([^<]+\\)</a>" nil t)
          (push (match-string 1) annotated))
        (should (equal (nreverse annotated) '("First" "Nested" "Overview")))))))

(ert-deftest tex2html-exercises-review-labels-preserve-progress-and-destinations ()
  (tex2html-test--in-content-root
    (should (zerop (call-process "git" nil nil nil "init" "-q")))
    (tex2html-test--write "sheet.tex" "\\title{Review labels}")
    (should (zerop (call-process "git" nil nil nil "add" "--" "sheet.tex")))
    (let ((body (concat
                 "<div class=\"problem\" id=\"pr:back-a1&amp;\" "
                 "data-progress-ids=\"[&quot;TAG&quot;,&quot;old&quot;]\"><p><strong>Problem 1</strong></p></div>\n"
                 "<div class=\"exercise\" id=\"pr:Back-a2&amp;\"><p><strong>Exercise 2</strong></p></div>\n"
                 "<div class=\"problem\" id=\"pr:back-a3&amp;extra\"><p><strong>Problem 3</strong></p></div>"))
          (index-marker "<meta name=\"tex-site:review-problems\"[^>]*>")
          original-listing)
      (dolist (options '("" ",\"reviewLabels\":[\"pr:back-[ab]?&\"]"))
        (tex2html-test--write
         "config.json"
         (concat "{\"modules\":{\"exercises\":{\"documents\":[\"*\"]" options "}}}"))
        (let ((sheet (tex2html-test--page "sheet.tex" body)))
          (tex2html-test--write "sheet.html" sheet)
          (tex2html-make-index)
          (let ((index (tex2html-test--read "index.html"))
                (listing (tex2html-test--read "listing.json")))
            (if (string-empty-p options)
                (progn
                  (setq original-listing listing)
                  (should-not (string-search "data-progress-review" sheet))
                  (should-not (string-match-p index-marker index)))
              (with-temp-buffer
                (insert sheet)
                (goto-char (point-min))
                (should (re-search-forward "<div[^>]* data-progress-review=\"\"[^>]*>" nil t))
                (let ((tag (match-string 0)))
                  (should (equal (tex2html-html-attribute "id" tag) "pr:back-a1&amp;"))
                  (should (equal (tex2html-html-attribute "data-progress-ids" tag)
                                 "[&quot;TAG&quot;,&quot;old&quot;]")))
                (should-not (search-forward "data-progress-review" nil t)))
              (should (equal listing original-listing))
              (should (string-match index-marker index))
              (should (equal (json-parse-string
                              (xml-substitute-special
                               (tex2html-html-attribute "content" (match-string 0 index))))
                             [["pr:back-a1&" ["TAG" "old"]]])))))))))

(ert-deftest tex2html-fix-item-labels ()
  "Marked item labels become hanging labels; other items are unchanged."
  (with-temp-buffer
    (insert "<ol>\n<li><p>(i) a</p></li>\n<li><p>plain</p></li>\n</ol>")
    (tex2html--fix-item-labels)
    (should (equal (buffer-string)
                   (concat "<ol>\n<li class=\"tex-labeled-item\"><p>"
                           "<span class=\"tex-item-label\">(i)</span> a</p></li>\n"
                           "<li><p>plain</p></li>\n</ol>")))))
