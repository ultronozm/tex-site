;;; tex2html.el --- routines for generating html from latex  -*- lexical-binding: t; -*-

;; Copyright (C) 2023-2026  Paul D. Nelson

;; Author: Paul D. Nelson <nelson.paul.david@gmail.com>
;; Keywords: tex

;; SPDX-License-Identifier: MIT
;; See the file LICENSE in the tex-site repository.

;;; Commentary:

;;

;;; Code:

(require 'cl-lib)
(require 'json)
(require 'subr-x)
(require 'seq)
(require 'ox-html)
(require 'sgml-mode)
(require 'xml)

(defconst tex2html-engine-directory
  (file-name-directory (or load-file-name buffer-file-name))
  "Directory containing the converter and its shell entry points.")

(defconst tex2html-modules-directory
  (expand-file-name "../modules" tex2html-engine-directory)
  "Directory containing the engine's module manifests.")

(defcustom tex2html-config-file "config.json"
  "JSON configuration file for the TeX notes site."
  :type 'string
  :group 'tex2html)

(defun tex2html-read-config (&optional directory)
  "Read `tex2html-config-file' from DIRECTORY as an alist.
Return nil when the file does not exist."
  (let ((file (expand-file-name tex2html-config-file
                                (or directory default-directory)))
        (json-object-type 'alist)
        (json-array-type 'list)
        (json-key-type 'string))
    (when (file-exists-p file)
      (json-read-file file))))

(defun tex2html-config-get (keys &optional default directory)
  "Return nested config value at KEYS, or DEFAULT.
KEYS is a list of string keys read from `tex2html-config-file'."
  (let ((value (tex2html-read-config directory)))
    (while (and keys value)
      (setq value (alist-get (pop keys) value nil nil #'string=)))
    (or value default)))

(defun tex2html-exclude-from-config (&optional directory)
  "Read and parse the `exclude' field from config.json in DIRECTORY."
  (tex2html-config-get '("exclude") nil directory))

(defun tex2html--excluded-file-p (filename exclude-list)
  "Return non-nil when FILENAME is named by EXCLUDE-LIST.
EXCLUDE-LIST may contain either `foo.tex' or `foo'."
  (let ((base (file-name-nondirectory filename))
        (stem (file-name-sans-extension
               (file-name-nondirectory filename))))
    (or (member base exclude-list)
        (member stem exclude-list))))

(defun tex2html-buildable-tex-files (&optional directory)
  "Return tracked standalone top-level TeX files in DIRECTORY."
  (let* ((default-directory (or directory default-directory))
         (exclude-list (tex2html-exclude-from-config default-directory))
         (chapters (assoc "chapters" (tex2html-config-get '("modules"))))
         (chapter-output (when chapters
                           (file-truename (or (assoc-default "output" (cdr chapters))
                                              "chapters.tex"))))
         (files (split-string
                 (shell-command-to-string "git ls-files -- '*.tex'")
                 "\n" t)))
    (cl-remove-if
     (lambda (file)
       (or (string-match-p "/" file)
           (and chapter-output (equal (file-truename file) chapter-output))
           (tex2html--excluded-file-p file exclude-list)))
     files)))

(defun tex2html-buildable-org-files (&optional directory)
  "Return tracked standalone top-level Org files in DIRECTORY.
`index.org' is reserved for the site index template."
  (let* ((default-directory (or directory default-directory))
         (exclude-list (tex2html-exclude-from-config default-directory))
         (files (split-string
                 (shell-command-to-string "git ls-files -- '*.org'")
                 "\n" t)))
    (cl-remove-if
     (lambda (file)
       (or (string-match-p "/" file)
           (string= (file-name-nondirectory file) "index.org")
           (tex2html--excluded-file-p file exclude-list)))
     files)))

(defcustom tex2html-theorem-names
  '("theorem" "lemma" "proposition" "corollary" "conjecture"
    "definition" "example" "remark" "exercise" "problem" "question"
    "solution" "note" "remark" "notation" "assumption" "hypothesis"
    "claim" "summary" "answer" "criterion" "summary")
  "List of theorem-like environments."
  :type '(repeat string)
  :group 'tex2html)

(defun tex2html--read-tex-group ()
  "Read the balanced TeX brace group at point, leaving point after it.
Return nil and leave point unchanged if there is no balanced group."
  (when (eq (char-after) ?{)
    (let ((beg (point))
          (depth 1))
      (forward-char)
      (while (and (> depth 0) (not (eobp)))
        (pcase (char-after)
          (?{ (cl-incf depth))
          (?} (cl-decf depth))
          (?\\ (forward-char)))
        (unless (eobp)
          (forward-char)))
      (if (zerop depth)
          (buffer-substring-no-properties (1+ beg) (1- (point)))
        (goto-char beg)
        nil))))

(defun tex2html--unwrap-tex-group (text)
  "Strip complete outer brace groups from TEXT, leaving nested groups intact."
  (with-temp-buffer
    (insert text)
    (goto-char (point-min))
    (while (and (tex2html--read-tex-group) (eobp))
      (delete-char -1)
      (goto-char (point-min))
      (delete-char 1))
    (buffer-string)))

(defvar tex2html--label-area nil
  "Area code of the note whose labels are being read, or nil.
A chapter table with area labels writes numbers such as \"7.1\" in a
note of area ERH as \\csname chapters@@number\\endcsname {ERH} {7}.1 in
the aux file, or as \\chapters@@number {ERH}{7}.1 in tex-site 1.12.0.
`tex2html-label-number-hash-table' prints them as LaTeX does in a note
of this area: \"7.1\" in area ERH and \"ERH 7.1\" elsewhere.  A
chapter number, with no \".\" after it, keeps its code.")

(defconst tex2html--area-number-regexp
  (concat "\\(?:\\\\protect[ \t]*\\)?"
          "\\(?:\\\\chapters@@number"
          "\\|\\\\csname[ \t]*chapters@@number\\\\endcsname\\)"
          "[ \t]*{\\([A-Z]+\\)}[ \t]*{\\([^{}]*\\)}\\(\\.\\)?")
  "Match an area number written by the chapter table.")

(defun tex2html--area-number (text &optional area)
  "Print the area numbers in aux TEXT as LaTeX does in a note of AREA."
  (let ((case-fold-search nil))
    (replace-regexp-in-string
     tex2html--area-number-regexp
     (lambda (match)
       (let ((code (match-string 1 match))
             (digits (match-string 2 match))
             (dot (match-string 3 match)))
         (if (and dot (equal code area))
             (concat digits dot)
           (concat code " " digits dot))))
     text t t)))

(defun tex2html--aux-area (aux-file)
  "Return the area code that AUX-FILE records for its note, or nil."
  (when (file-readable-p aux-file)
    (with-temp-buffer
      (insert-file-contents aux-file)
      (let ((case-fold-search nil))
        (when (re-search-forward "\\\\chapters@@inarea{\\([A-Z]+\\)}" nil t)
          (match-string 1))))))

(defun tex2html-label-number-hash-table (aux-file)
  "Return a hash table mapping labels in AUX-FILE to their LaTeX numbers.
Print area numbers for a note in `tex2html--label-area'.  Return an
empty table if the file is unreadable."
  (let ((hash (make-hash-table :test 'equal)))
    (when (file-readable-p aux-file)
      (with-temp-buffer
        (insert-file-contents aux-file)
        (goto-char (point-min))
        (while (re-search-forward "^[ \t]*\\\\newlabel[ \t]*" nil t)
          (when-let* ((label (tex2html--read-tex-group))
                      (data (progn
                              (skip-chars-forward " \t")
                              (tex2html--read-tex-group)))
                      (number (with-temp-buffer
                                (insert data)
                                (goto-char (point-min))
                                (tex2html--read-tex-group))))
            (puthash label (tex2html--area-number (tex2html--unwrap-tex-group number)
                                                 tex2html--label-area)
                     hash)))))
    hash))

(defun tex2html--label-number (labels label)
  "Return LABEL's number in LABELS if it is nonempty."
  (let ((number (gethash label labels)))
    (and number (not (string-empty-p number)) number)))

(defun tex2html-collect-external-documents-in-tex-buffer ()
  "Collect external documents referenced in current TeX buffer.
Return a list of plists with keys `:prefix', `:stem', `:tex', and
`:aux'.  Missing aux files are reported as warnings, not errors:
conversion should still produce visible `??' markers and CI should
report the dangling dependency."
  (save-restriction
    (widen)
    (save-excursion
      (goto-char (point-min))
      (let ((documents nil))
        (while (re-search-forward
                "^\\s-*\\\\externaldocument\\(?:\\[\\([^]]+\\)\\]\\)?{\\([^}]+\\)}" nil t)
          (let* ((prefix (or (match-string 1) ""))
                 (stem (match-string 2))
                 (aux-file (concat stem ".aux"))
                 (tex-file (concat stem ".tex")))
            (unless (file-exists-p aux-file)
              (message "Warning: external .aux file %s does not exist" aux-file))
            (push (list :prefix prefix
                        :stem stem
                        :tex tex-file
                        :aux aux-file)
                  documents)))
        documents))))

(defun tex2html-collect-external-auxfiles-in-tex-buffer ()
  "Collect names of .aux files referenced in current TeX buffer.
This compatibility wrapper keeps the old return shape.  Missing aux files
are included and later treated as empty label tables."
  (mapcar
   (lambda (document) (plist-get document :aux))
   (tex2html-collect-external-documents-in-tex-buffer)))

(defun tex2html--external-document-from-auxfile (auxfile)
  "Construct an external-document plist from AUXFILE."
  (let ((stem (file-name-sans-extension auxfile)))
    (list :prefix ""
          :stem stem
          :tex (concat stem ".tex")
          :aux auxfile)))

(defvar tex2html-scripts)

(defconst tex2html-proof-style
  "<style>
/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
.proof .toggle-proof { cursor: pointer; }
.proof.folded > :not(:first-child),
.proof.folded > p:first-child > .proof-rest { display: none; }
.proof.folded .toggle-proof::after { content: \" (...)\"; }
</style>"
  "Style that folds the proofs, added by
`tex2html-postprocess-make-proof-links-toggleable'.")

(defun tex2html-postprocess-make-proof-links-toggleable ()
  "Make each proof fold when its caption is clicked.
The caption (\"Proof.\", \"Proof of (3).\") becomes a button and the
rest of the first paragraph goes into a span; the style hides that
span and the proof's other blocks when the proof has the class
`folded'.  Everything stays valid HTML, however long the proof is and
whatever its caption holds."
  (interactive)
  (goto-char (point-min))
  (when (re-search-forward "</head>" nil t)
    (replace-match (concat tex2html-proof-style "\n</head>") t t))
  (goto-char (point-min))
  (when (re-search-forward "</body>" nil t)
    (replace-match (concat tex2html-scripts "\n</body>") t t))
  (goto-char (point-min))
  (while (re-search-forward
          "<div class=\"proof\">[[:space:]]*<p><em>\\(\\(?:.\\|\n\\)*?\\)</em>"
          nil t)
    (let ((caption (match-string 1)))
      (replace-match
       (concat "<div class=\"proof\">\n<p><em class=\"toggle-proof\""
               " role=\"button\" tabindex=\"0\" aria-expanded=\"true\">"
               caption "</em><span class=\"proof-rest\">")
       t t)
      (when (search-forward "</p>" nil t)
        (replace-match "</span></p>" t t)))))

(defconst tex2html--display-regexp
  "<span\\b[^>]* class=\"math display\"[^>]*>"
  "Opening tag of a display equation in Pandoc's HTML.")

(defun tex2html--html-attribute-regexp (name)
  "Match attribute NAME, capturing the quoted value and its contents."
  (concat "[[:space:]]" (regexp-quote name) "[[:space:]]*=[[:space:]]*"
          "\\(\"\\([^\"]*\\)\"\\|'\\([^']*\\)'\\)"))

(defun tex2html-html-attribute (name tag)
  "Return the escaped value of quoted attribute NAME in TAG, or nil."
  (save-match-data
    (when (string-match (tex2html--html-attribute-regexp name) tag)
      (or (match-string 2 tag) (match-string 3 tag)))))

(defun tex2html--display-rows (end outer rows-p)
  "Read a display up to END, with optional OUTER environment.
Split that environment at row separators when ROWS-P is non-nil.
Each row is (TAGGED LABELS END), with label records (TEXT BEG END NESTED).
TeX comments, macro arguments and nested environments can contain row
separators that do not end the current display row."
  (let ((depth 0) environments tagged labels rows)
    (while (re-search-forward "\\\\\\([[:alpha:]@]+\\|[^\n]\\)\\|[%{}]" end t)
      (let ((command (match-string 1))
            (beg (match-beginning 0)))
        (pcase (match-string 0)
          ("%" (goto-char (min end (line-end-position))))
          ("{" (cl-incf depth))
          ("}" (cl-decf depth)))
        (pcase command
          ("]"
           (when (and (zerop depth) (null environments))
             (setq end beg)
             (goto-char end)))
          ((or "begin" "end" "label" "tag")
           (skip-chars-forward " \t\n\r" end)
           (when (and (equal command "tag") (eq (char-after) ?*))
             (forward-char)
             (skip-chars-forward " \t\n\r" end))
           (when-let* ((value (tex2html--read-tex-group)))
             (pcase command
               ("begin" (push value environments))
               ("end"
                (when (and (null (cdr environments)) (equal value outer))
                  (push (list tagged (nreverse labels) beg) rows)
                  (setq tagged nil labels nil))
                (pop environments))
               ("label"
                (push (list (xml-substitute-special value) beg (point)
                            (or (> depth 0) (if outer (cdr environments) environments)))
                      labels))
               ("tag" (setq tagged t)))))
          ("\\"
           (when (and rows-p (zerop depth) (null (cdr environments))
                      (equal (car environments) outer))
             (push (list tagged (nreverse labels) beg) rows)
             (setq tagged nil labels nil))))))
    (nreverse (cons (list tagged (nreverse labels) end) rows))))

(defun tex2html--label-display (beg end labels)
  "Tag the display between BEG and END and return its LaTeX label names.
LABELS maps labels to LaTeX numbers.  Edit from the end of the display
so positions in earlier rows stay valid."
  (goto-char beg)
  (let* ((outer (when (looking-at "[[:space:]]*\\\\\\[[[:space:]]*\\\\begin{\\([^}]+\\)}")
                  (match-string 1)))
         (outer-aligned (and (equal outer "aligned") (match-beginning 1)))
         (aligned-end
          (and outer-aligned
               (save-excursion
                 (goto-char end)
                 (when (re-search-backward
                        "\\\\end{\\(aligned\\)}[[:space:]]*\\\\\\][[:space:]]*"
                        beg t)
                   (and (= (match-end 0) end)
                        (copy-marker (match-beginning 1)))))))
         (rows (tex2html--display-rows
                end (if (and outer-aligned (not aligned-end)) nil outer)
                (or aligned-end
                    (member outer '("align" "align*" "alignat" "alignat*"
                                    "flalign" "flalign*" "gather" "gather*")))))
         needs-tags anchors)
    (dolist (row (reverse rows))
      (pcase-let ((`(,tagged ,records ,row-end) row))
        (when (or tagged records)
          (setq needs-tags t))
        (when records
          (let ((tag-at (unless tagged
                          (copy-marker (if (nth 3 (car records))
                                           row-end
                                         (nth 2 (car records)))))))
            (dolist (record (reverse (cdr records)))
              ;; MathJax accepts only one label on a row.  HTML keeps every anchor.
              (delete-region (nth 1 record) (nth 2 record)))
            (when tag-at
              (goto-char tag-at)
              (set-marker tag-at nil)
              (insert "\\tag{" (xml-escape-string
                                 (or (tex2html--label-number labels (caar records)) "??")) "}")))
          (setq anchors (append (mapcar #'car records) anchors)))))
    ;; An actual nested aligned must stay nested.  Only a whole display
    ;; made from aligned needs promotion when it carries row tags.
    (when aligned-end
      (when needs-tags
        (goto-char aligned-end)
        (delete-char (length "aligned"))
        (insert "align")
        (goto-char outer-aligned)
        (delete-char (length "aligned"))
        (insert "align"))
      (set-marker aligned-end nil))
    (delete-dups anchors)))

(defun tex2html--label-displays (label-number-hash)
  "Number and anchor the labeled display equations in the current buffer.
LABEL-NUMBER-HASH maps labels to numbers LaTeX assigned them."
  (goto-char (point-min))
  (while (re-search-forward tex2html--display-regexp nil t)
    (let* ((tag (match-string 0))
           (span-beg (match-beginning 0))
           (body-beg (point))
           (body-end (search-forward "</span>" nil t)))
      (when body-end
        (let* ((end (copy-marker body-end))
               (id (tex2html-html-attribute "id" tag))
               (labels (tex2html--label-display body-beg (- body-end 7)
                                                label-number-hash)))
          (when (and labels (not id))
            (goto-char (+ span-beg (length "<span")))
            (insert " id=\"" (xml-escape-string (pop labels)) "\""))
          (goto-char span-beg)
          (dolist (label labels)
            (let ((escaped (xml-escape-string label)))
              (unless (equal id escaped)
                (insert "<span id=\"" escaped "\"></span>"))))
          (goto-char end)
          (set-marker end nil))))))

(defun tex2html--theorem-environments (tex-file)
  "Return the known theorem environments and those declared in TEX-FILE."
  (let ((names tex2html-theorem-names))
    (dolist (line (and tex-file (file-readable-p tex-file)
                       (tex2html--tex-file-lines tex-file)))
      (when (string-match "\\\\newtheorem\\*?[ \t]*{\\([^}]+\\)}" line)
        (push (match-string 1 line) names)))
    (append names (tex2html-config-get '("boxed-environments")))))

(defun tex2html--theorem-counters (tex-file)
  "Map the theorem environments declared in TEX-FILE to their counters.
An independent counter has scope 'document or 'section.  A shared
counter is named by a string.  A starred or unsupported declaration
has value nil."
  (let ((counters (make-hash-table :test 'equal))
        (case-fold-search nil))
    (when (and tex-file (file-readable-p tex-file))
      (with-temp-buffer
        (insert-file-contents tex-file)
        (tex2html--strip-tex-comments)
        (while (re-search-forward
                "\\\\newtheorem\\(\\*\\)?[[:space:]]*{\\([^}]+\\)}" nil t)
          (let ((starred (match-string 1))
                (env (match-string 2))
                shared)
            (skip-chars-forward " \t\n")
            (when (looking-at "\\[\\([^]]+\\)\\]")
              (setq shared (string-trim (match-string 1)))
              (goto-char (match-end 0))
              (skip-chars-forward " \t\n"))
            (puthash env
                     (when (and (tex2html--read-tex-group) (not starred))
                       (skip-chars-forward " \t\n")
                       (cond
                        (shared shared)
                        ((looking-at "\\[[[:space:]]*section[[:space:]]*\\]") 'section)
                        ((not (eq (char-after) ?\[)) 'document)))
                     counters)))
        (goto-char (point-min))
        (let ((preamble-end (save-excursion
                              (re-search-forward "\\\\begin[[:space:]]*{document}" nil t))))
          (while (re-search-forward
                  "\\\\numberwithin[[:space:]]*{\\([^}]+\\)}[[:space:]]*{\\([^}]+\\)}"
                  preamble-end t)
            (let ((counter (string-trim (match-string 1)))
                  (parent (string-trim (match-string 2))))
              (when (memq (gethash counter counters) '(section document))
                (puthash counter (and (equal parent "section") 'section) counters))))
          (goto-char (point-min))
          ;; An explicit \theCOUNTER redefinition can change the printed number.
          (while (re-search-forward
                  "\\\\renewcommand\\*?[[:space:]]*{?[[:space:]]*\\\\the\\([[:alpha:]@]+\\)"
                  preamble-end t)
            (let ((counter (match-string 1)))
              (when (gethash counter counters)
                (puthash counter nil counters)))))))
    counters))

(defun tex2html--count-statement (counter counts number prefix)
  "Advance COUNTER in COUNTS and return its number with optional PREFIX.
If NUMBER comes from the aux file, use it to seed the count."
  (if number
      (when (string-match "[0-9]+\\'" number)
        (puthash counter (string-to-number (match-string 0 number)) counts))
    (let ((count (1+ (gethash counter counts 0))))
      (puthash counter count counts)
      (setq number (if prefix (format "%s.%d" prefix count)
                     (number-to-string count)))))
  number)

(defun tex2html--number-statements (labels &optional tex-file)
  "Number theorem divs using aux LABELS and declarations in TEX-FILE.
When html.numberUnlabeled is enabled, infer numbers for supported
counters.  Only aux numbers are recorded in data-tex-number."
  (let* ((infer (eq (tex2html-config-get '("html" "numberUnlabeled")) t))
         (counters (and infer (tex2html--theorem-counters tex-file)))
         (environments (if infer
                           (append tex2html-theorem-names (tex2html--hash-keys counters)
                                   (tex2html-config-get '("boxed-environments")))
                         (tex2html--theorem-environments tex-file)))
         (document-counts (make-hash-table :test 'equal))
         (section-counts (make-hash-table :test 'equal))
         (section-number "0"))
    (goto-char (point-min))
    (while (re-search-forward (if infer "<\\(?:div\\|h1\\)\\b[^>]*>" "<div\\b[^>]*>")
                              nil t)
      (let* ((tag (match-string 0))
             (classes (split-string (or (tex2html-html-attribute "class" tag) "")))
             (heading (string-prefix-p "<h1" tag))
             (kind (unless heading
                     (cl-find-if (lambda (class) (member class environments)) classes))))
        (when (or heading kind)
          (let* ((id (tex2html-html-attribute "id" tag))
                 (label (unless (string-empty-p (or id ""))
                          (xml-substitute-special id)))
                 (number (and label (tex2html--label-number labels label))))
            (if heading
                (unless (or (member "title" classes) (member "unnumbered" classes))
                  (setq section-number number)
                  (clrhash section-counts))
              (when label
                (backward-char)
                (unless (tex2html-html-attribute "data-tex-kind" tag)
                  (insert " data-tex-kind=\"" (xml-escape-string kind) "\""))
                (when (and number (not (tex2html-html-attribute "data-tex-number" tag)))
                  (insert " data-tex-number=\"" (xml-escape-string number) "\""))
                (forward-char))
              (when (and infer (not (member "unnumbered" classes)))
                (let* ((shared (gethash kind counters))
                       (counter (if (stringp shared) shared kind))
                       (scope (gethash counter counters))
                       (counts (pcase scope
                                 ('section (and section-number section-counts))
                                 ('document document-counts))))
                  (when counts
                    (let ((counted (tex2html--count-statement
                                    counter counts number
                                    (and (eq scope 'section) section-number))))
                      (unless label
                        (setq number counted))))))
              (when (and number
                         (looking-at "[[:space:]]*<p><strong>[^<]*? \\([0-9][0-9.]*\\)</strong>"))
                (replace-match (xml-escape-string number) t t nil 1)))))))))

(defun tex2html--strip-tex-comments ()
  "Remove TeX comments from the current buffer."
  (goto-char (point-min))
  (while (re-search-forward "^.*%" nil t)
    (let* ((beg (match-beginning 0))
           (line (buffer-substring-no-properties beg (line-end-position)))
           (text (tex2html--strip-tex-comment line)))
      (delete-region (+ beg (length text)) (line-end-position))))
  (goto-char (point-min)))

(defun tex2html--script-json (value)
  "Encode VALUE as JSON safe to embed in an HTML script element."
  (let ((json-encoding-pretty-print nil))
    (replace-regexp-in-string "<" "\\u003c" (json-encode value) t t)))

(defun tex2html-mathjax-macros (tex-file)
  "Return the math macros of TEX-FILE's preamble as MathJax definitions.
The value is an alist (NAME . DEFINITION), where DEFINITION is the
body, or a vector [BODY N] or [BODY N DEFAULT] for macros with
arguments, as in MathJax's tex.macros option.  It covers \\newcommand,
\\renewcommand, \\providecommand, \\DeclareMathOperator and argument-free
\\def; internal macros (\\thesection, names with @) are left out."
  (when (file-exists-p tex-file)
    (with-temp-buffer
      (insert-file-contents tex-file)
      (tex2html--strip-tex-comments)
      (when (re-search-forward "\\\\begin[ \t\n]*{document}" nil t)
        (delete-region (match-beginning 0) (point-max)))
      (goto-char (point-min))
      (let (macros)
        (while (re-search-forward
                (concat "\\\\\\(\\(?:re\\)?newcommand\\|providecommand\\|DeclareMathOperator\\|def\\)"
                        "\\(\\*?\\)[ \t]*{?\\\\\\([A-Za-z]+\\)}?[ \t]*")
                nil t)
          (let* ((kind (match-string 1))
                 (star (match-string 2))
                 (name (match-string 3))
                 (nargs (and (looking-at "\\[\\([0-9]\\)\\][ \t]*")
                             (prog1 (string-to-number (match-string 1))
                               (goto-char (match-end 0)))))
                 (default (and nargs
                               (looking-at "\\[\\([^]]*\\)\\][ \t]*")
                               (prog1 (match-string 1)
                                 (goto-char (match-end 0)))))
                 (body (and (not (and (string= kind "def")
                                      (not (eq (char-after) ?{))))
                            (tex2html--read-tex-group))))
            (when (and body
                       (not (string-prefix-p "the" name))
                       (not (string-match-p "@" body))
                       (or (not (equal kind "providecommand"))
                           (not (assoc name macros))))
              (when (string= kind "DeclareMathOperator")
                (setq body (format "\\operatorname%s{%s}" star body)))
              (setf (alist-get name macros nil nil #'equal)
                    (cond (default (vector body nargs default))
                          (nargs (vector body nargs))
                          (t body))))))
        (nreverse macros)))))

(defun tex2html-add-mathjax-macros (tex-file)
  "Define TEX-FILE's preamble macros for MathJax in the HTML buffer.
Pandoc expands them in the math it converts, but not in math it leaves
alone or in fragments converted without the preamble."
  (when-let* ((macros (tex2html-mathjax-macros tex-file)))
    (save-excursion
      (goto-char (point-min))
      (when (and (not (save-excursion (search-forward "window.MathJax" nil t)))
                 (let ((case-fold-search t))
                   (re-search-forward "<script\\b[^>]*mathjax[^>]*>" nil t)))
        (goto-char (match-beginning 0))
        (insert "<script>window.MathJax = {tex: {macros: "
                (tex2html--script-json macros)
                "}};</script>\n  ")))))

(defun tex2html--external-label-tables (documents)
  "Add HTML paths and aux label tables to external DOCUMENTS."
  (mapcar (lambda (document)
            (let ((aux (plist-get document :aux)))
              (append document
                      (list :html (concat (file-name-sans-extension aux) ".html")
                            :labels (tex2html-label-number-hash-table aux)))))
          documents))

(defun tex2html--fix-references (labels documents)
  "Resolve references from LABELS and external DOCUMENTS."
  (goto-char (point-min))
  (while (re-search-forward
          (concat "href=\"\\([^\"]+\\)\"[^>]+data-reference-type=\"\\(ref\\|eqref\\)\""
                  "[^>]+data-reference=\"\\([^\"]+\\)\"[^>]*>\\([^<]+\\)</a>")
          nil t)
    (let* ((eqref (equal (match-string 2) "eqref"))
           (label (xml-substitute-special (match-string 3)))
           (number (tex2html--label-number labels label))
           href)
      (unless number
        (cl-loop for document in documents
                 for prefix = (plist-get document :prefix)
                 when (string-prefix-p prefix label)
                 do (let ((original (substring label (length prefix))))
                      (when (setq number (tex2html--label-number
                                          (plist-get document :labels) original))
                        (setq href (concat (plist-get document :html) "#" original))
                        (cl-return)))))
      ;; Escaping may run regexp functions, which would clobber the match.
      (let ((text (save-match-data (xml-escape-string (or number "??")))))
        (replace-match (if eqref (concat "(" text ")") text) t t nil 4))
      (when href
        (replace-match (save-match-data (xml-escape-string href)) t t nil 1))))
  (goto-char (point-min))
  (let ((stems (mapcar (lambda (doc)
                         (file-name-sans-extension (plist-get doc :aux)))
                       documents)))
    (when stems
      (while (re-search-forward (concat "href=\"\\(" (regexp-opt stems)
                                        "\\)\\.pdf\"") nil t)
        (replace-match "href=\"\\1.html\"" t)))))

(defun tex2html--restore-heading-ids (labels tex-file)
  "Move LaTeX LABELS from layout wrappers back to their first heading.
Pandoc can promote a heading's ID to the enclosing environment.  Only
consider wrappers with just a class and ID, excluding statement
environments in TEX-FILE.  Leave Pandoc's generated IDs alone."
  (goto-char (point-min))
  (let ((id-regexp (tex2html--html-attribute-regexp "id"))
        statements)
    (while (re-search-forward
            (rx (group "<" (or "div" "section")
                       (= 2 (+ space) (or "id" "class") (* space) "=" (* space)
                          (or (seq "\"" (* (not "\"")) "\"") (seq "'" (* (not "'")) "'")))
                       (* space) ">")
                (* space) (group "<h" (in "1-6") word-boundary (* (not ">")) ">"))
            nil t)
      (let ((start (match-beginning 1))
            (wrapper (match-string 1))
            (heading (match-string 2)))
        (unless statements
          (setq statements (cons "proof" (tex2html--theorem-environments tex-file))))
        (when-let* ((class (tex2html-html-attribute "class" wrapper))
                    (classes (split-string class))
                    ((not (seq-intersection classes statements)))
                    ((not (tex2html-html-attribute "id" heading)))
                    (id (tex2html-html-attribute "id" wrapper))
                    ((gethash (xml-substitute-special id) labels)))
          ;; Move the attribute verbatim, including quoting and HTML entities.
          (string-match id-regexp wrapper)
          (delete-region (+ start (match-beginning 0)) (+ start (match-end 0)))
          (backward-char)
          (insert (match-string 0 wrapper)))))))

(defun tex2html--number-sections (labels)
  "Number section headings with LABELS and copy their text into the TOC."
  (let ((headings (make-hash-table :test 'equal)))
    (goto-char (point-min))
    (while (re-search-forward "<h[1-6]\\b[^>]*>\\(\\(?:.\\|\n\\)*?\\)</h[1-6]>" nil t)
      (let* ((tag (buffer-substring-no-properties (match-beginning 0) (match-beginning 1)))
             (id (tex2html-html-attribute "id" tag)))
        (when id
          (let* ((label (save-match-data (xml-substitute-special id)))
                 (number (tex2html--label-number labels label))
                 (heading (concat (when number (concat "§" (xml-escape-string number) ". "))
                                  (match-string 1))))
            (when number
              (replace-match heading t t nil 1))
            (puthash id heading headings)))))
    (goto-char (point-min))
    (while (re-search-forward
            "<a href=\"#\\([^\"]+\\)\"[[:space:]]+id=\"toc-[^\"]*\">\\(\\(?:.\\|\n\\)*?\\)</a>"
            nil t)
      (when-let* ((heading (gethash (match-string 1) headings)))
        ;; Keep inline formatting, but a TOC link cannot contain other links.
        (replace-match (replace-regexp-in-string "</?a\\b[^>]*>" "" heading)
                       t t nil 2)))))

(defun tex2html--bibitems (tex-file)
  "Return (KEY LABEL BODY) records for TEX-FILE's thebibliography."
  (when (file-readable-p tex-file)
    (with-temp-buffer
      (insert-file-contents tex-file)
      (tex2html--strip-tex-comments)
      (when (re-search-forward "\\\\begin[ \t\n]*{thebibliography}" nil t)
        (let ((end (save-excursion
                     (when (re-search-forward "\\\\end[ \t\n]*{thebibliography}" nil t)
                       (match-beginning 0))))
              (item-re "\\\\bibitem[ \t\n]*\\(?:\\[\\([^]]*\\)\\][ \t\n]*\\)?{\\([^}]+\\)}")
              (n 0) items)
          (while (and end (re-search-forward item-re end t))
            (let* ((key (string-trim (match-string 2)))
                   (label (or (match-string 1) (number-to-string (cl-incf n))))
                   (body (buffer-substring-no-properties
                          (point) (save-excursion
                                    (if (re-search-forward item-re end t)
                                        (match-beginning 0)
                                      end)))))
              (push (list key (tex2html-detex label) (string-trim body)) items)))
          (nreverse items))))))

(defun tex2html--render-bib-entry (body)
  "Convert bibliography entry BODY from LaTeX to HTML."
  (with-temp-buffer
    (insert body)
    (if (equal 0 (call-process-region
                  (point-min) (point-max)
                  (expand-file-name "convert.sh" tex2html-engine-directory)
                  t '(t nil) nil "--fragment"))
        (string-trim (buffer-string))
      (message "Warning: Pandoc could not convert bibliography entry: %s" body)
      (xml-escape-string (tex2html-detex body)))))

(defun tex2html--insert-bib-entry (item)
  "Insert HTML for the bibliography ITEM (KEY LABEL BODY)."
  (cl-destructuring-bind (key label body) item
    (let ((html (tex2html--render-bib-entry body))
          (caption (concat "<span class=\"bib-label\">["
                           (xml-escape-string label) "]</span> ")))
      (insert "<div class=\"bib-entry\" id=\"ref-" (xml-escape-string key) "\">\n")
      (if (string-prefix-p "<p>" html)
          (insert "<p>" caption (substring html 3))
        (insert "<p>" caption "</p>\n" html))
      (insert "\n</div>\n"))))

(defun tex2html--fix-citations (items)
  "Link citeproc placeholders for thebibliography ITEMS to their entries."
  (goto-char (point-min))
  (while (re-search-forward
          "<span class=\"citation\" data-cites=\"\\([^\"]+\\)\">" nil t)
    (let* ((beg (match-beginning 0))
           (content (point))
           (keys (split-string (match-string 1)))
           (end (copy-marker (save-excursion
                               (goto-char beg)
                               (sgml-skip-tag-forward 1)
                               (- (point) (length "</span>")))))
           linked)
      (while (re-search-forward "<strong>\\([^<]+\\)[?]</strong>" end t)
        (let* ((key (match-string 1))
               (label (cadr (assoc (xml-substitute-special key) items))))
          (when label
            (replace-match (format "<a href=\"#ref-%s\">%s</a>"
                                   key (xml-escape-string label))
                           t t)
            (setq linked t))))
      (when (and linked (eq (char-after content) ?\() (eq (char-before end) ?\)))
        (goto-char end)
        (delete-char -1)
        (insert "]")
        (goto-char content)
        (delete-char 1)
        (insert "["))
      (goto-char end)
      (unless linked
        ;; Keep the traditional link for plain citations handled by citeproc.
        (when (and (eq (char-after content) ?\() (eq (char-before end) ?\))
                   (not (string-search "<" (buffer-substring-no-properties content end))))
          (delete-region end (+ end (length "</span>")))
          (insert "</a>")
          (delete-region beg content)
          (goto-char beg)
          (insert "<a href=\"#ref-" (car keys) "\">")))
      (goto-char end)
      (set-marker end nil))))

(defun tex2html--fix-bibliography (tex-file)
  "Restore Pandoc's thebibliography entries from TEX-FILE and link citations."
  (let ((items (tex2html--bibitems tex-file)))
    (goto-char (point-min))
    (if (and items (re-search-forward "<div class=\"thebibliography\">" nil t))
        (let ((beg (match-beginning 0)))
          (goto-char beg)
          (sgml-skip-tag-forward 1)
          (delete-region beg (point))
          (insert "<h1 class=\"unnumbered\" id=\"references\">References</h1>\n"
                  "<div class=\"thebibliography\">\n")
          (mapc #'tex2html--insert-bib-entry items)
          (insert "</div>"))
      (setq items nil))
    (tex2html--fix-citations items)))

(defun tex2html--fix-math ()
  "Brace compound accent and operator arguments in Pandoc's math spans."
  (goto-char (point-min))
  (while (re-search-forward "<span\\b[^>]* class=\"math \\(?:inline\\|display\\)\"[^>]*>" nil t)
    (when-let* ((end (save-excursion
                       (when (search-forward "</span>" nil t)
                         (copy-marker (match-beginning 0))))))
      (save-excursion
        (while (re-search-forward "\\\\mathop[[:space:]]*{" end t)
          (let ((beg (match-beginning 0)))
            (backward-char)
            (when (and (tex2html--read-tex-group) (looking-at "[_^]"))
              (insert "}")
              (save-excursion (goto-char beg) (insert "{"))))))
      (while (re-search-forward
              (concat "\\\\\\(bar\\|hat\\|tilde\\|widetilde\\|widehat\\|overline"
                      "\\|underline\\|vec\\|dot\\|ddot\\|check\\|breve\\)"
                      "[[:space:]]*\\(\\\\\\(?:math[a-z]+\\|operatorname\\*?\\|boldsymbol\\)\\){")
              end t)
        (let ((argument (match-beginning 2)))
          (backward-char)
          (when (tex2html--read-tex-group)
            (insert "}")
            (save-excursion (goto-char argument) (insert "{")))))
      (goto-char end)
      (set-marker end nil))))

(defvar tex2html-postprocess-html-functions nil
  "Functions run in the HTML buffer after core postprocessing.
Each function receives the note's aux file as its sole argument.")

(defun tex2html--fix-item-labels ()
  "Turn item labels marked by U+E000 and U+E001 into hanging labels.
The converter marks the labels of \\item[...] in enumerate and itemize,
which Pandoc would otherwise drop."
  (goto-char (point-min))
  (while (re-search-forward "<li>\\(\\(?:<p>\\)?\\)\uE000\\(\\(?:.\\|\n\\)*?\\)\uE001 ?" nil t)
    (let ((para (match-string 1))
          (label (match-string 2)))
      (replace-match (concat "<li class=\"tex-labeled-item\">" para
                             "<span class=\"tex-item-label\">" label "</span> ")
                     t t)))
  (goto-char (point-min))
  (while (re-search-forward "[\uE000\uE001]" nil t)
    (replace-match "" t t)))

(defun tex2html-postprocess-html-buffer (&optional auxfile external-auxfiles tex-file)
  "Update Pandoc HTML for TEX-FILE using AUXFILE, then run the postprocess hook.
TEX-FILE defaults to the sibling of AUXFILE.  EXTERNAL-AUXFILES can
override the source's external documents for callers without xr prefixes."
  (setq auxfile (or auxfile (concat (file-name-sans-extension (buffer-file-name)) ".aux"))
        tex-file (or tex-file (concat (file-name-sans-extension auxfile) ".tex")))
  (let* ((tex2html--label-area (tex2html--aux-area auxfile))
         (labels (tex2html-label-number-hash-table auxfile))
         (documents (tex2html--external-label-tables
                     (if external-auxfiles
                         (mapcar #'tex2html--external-document-from-auxfile external-auxfiles)
                       (when (file-readable-p tex-file)
                         (with-temp-buffer
                           (insert-file-contents tex-file)
                           (tex2html-collect-external-documents-in-tex-buffer)))))))
    (tex2html-add-mathjax-macros tex-file)
    (tex2html--fix-bibliography tex-file)
    (tex2html--label-displays labels)
    (tex2html--fix-references labels documents)
    (tex2html--fix-math)
    (tex2html--fix-item-labels)
    (tex2html--restore-heading-ids labels tex-file)
    (tex2html--number-sections labels)
    (tex2html-postprocess-make-proof-links-toggleable)
    (tex2html--number-statements labels tex-file)
    (goto-char (point-min))
    (run-hook-with-args 'tex2html-postprocess-html-functions auxfile)))

(defcustom giscus-comment-script
  ""
  "Fallback script to add comments to HTML files.
When config.json has site.commentsScript, that value takes precedence.
Leave empty to disable comments."
  :type 'string
  :group 'tex2html)

(defcustom tex2html-scripts
  "<script>
/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
document.querySelectorAll(\".proof > p:first-child > .toggle-proof\").forEach(function(caption) {
  function flip(e) {
    if (e.target.closest(\"a\")) return;  // a link in the caption is only a link
    if (e.type === \"keydown\" && e.key !== \"Enter\" && e.key !== \" \") return;
    e.preventDefault();
    const folded = caption.closest(\".proof\").classList.toggle(\"folded\");
    caption.setAttribute(\"aria-expanded\", String(!folded));
  }
  caption.addEventListener(\"click\", flip);
  caption.addEventListener(\"keydown\", flip);
});
</script>
<script>
const toggleAll = document.querySelector(\"#toggle-all-proofs\");
if (toggleAll) toggleAll.addEventListener(\"click\", function(e) {
  e.preventDefault();
  const captions = document.querySelectorAll(\".proof > p:first-child > .toggle-proof\");
  const fold = [...captions].some(function(c) { return !c.closest(\".proof\").classList.contains(\"folded\"); });
  captions.forEach(function(c) {
    c.closest(\".proof\").classList.toggle(\"folded\", fold);
    c.setAttribute(\"aria-expanded\", String(!fold));
  });
});
</script>
"
  "Scripts to add to HTML files: they fold the proofs."
  :type 'string
  :group 'tex2html)

(defun tex2html-add-comment-script ()
  "Add script to HTML buffer that allows users to add comments."
  (interactive)
  (let ((script (or (tex2html-config-get '("site" "commentsScript"))
                    giscus-comment-script)))
    (when (and script (not (string-empty-p script)))
      (goto-char (point-min))
      (when (re-search-forward "</body>" nil t)
        (replace-match (concat script "\n</body>") t t)))))

(defun tex2html-add-style-to-html-head ()
  "Link the site's root stylesheet from the HTML buffer."
  (interactive)
  (let ((link "<link rel=\"stylesheet\" href=\"tex.css\">\n"))
    (goto-char (point-min))
    (if (re-search-forward "<style\\b" nil t)
        (progn
          (goto-char (match-beginning 0))
          (insert link))
      (tex2html-insert-head link))))

(defun tex2html-insert-head (&rest markup)
  "Insert MARKUP strings before the closing head tag, preserving point.
If the current buffer has no </head>, do nothing."
  (save-excursion
    (goto-char (point-min))
    (when (search-forward "</head>" nil t)
      (goto-char (match-beginning 0))
      (apply #'insert markup))))

(defun tex2html-add-tex-pdf-links (&optional file-name)
  (interactive)
  (goto-char (point-min))
  (when-let* ((style-beg (re-search-forward "<style\\(?:[[:space:]][^>]*\\)?>" nil t))
              (body-beg (search-forward "<body>" nil t))
              (base-filename
               (file-name-nondirectory (file-name-sans-extension
                                        (or file-name
                                            (buffer-file-name))))))
    (goto-char body-beg)
    (let* ((repo (tex2html-config-get '("site" "githubRepository")))
           (branch (tex2html-config-get '("site" "sourceBranch") "main"))
           (history-link
            (if (and repo (not (string-empty-p repo)))
                (format
                 "      <a href=\"https://github.com/%s/commits/%s/%s.tex\" class=\"my-link\">history</a>\n"
                 (xml-escape-string repo) (xml-escape-string branch)
                 (url-hexify-string base-filename))
              "")))
      (insert
       (format "
    <div class=\"my-links-container\">
%s
      <a href=\"%s.tex\" class=\"my-link\">tex</a>
      <a href=\"%s.pdf\" class=\"my-link\">pdf</a>
%s
      <a href=\".\" class=\"my-link\">home</a>
    </div>"
               (czm/format-git-time-string
                (shell-command-to-string
                 (concat "git log -1 --format=%aI -- "
                         (shell-quote-argument (concat base-filename ".tex")))))
               (url-hexify-string base-filename)
               (url-hexify-string base-filename)
               history-link)))
    (goto-char style-beg)
      (insert "
      .my-links-container {
        position: absolute;
        top: 0;
        right: 0;
        padding-right: 20px;
        padding-top: 10px;
      }
      .my-link {
        margin-left: 10px;
      }
      .my-links-container-2 { /* new CSS class for the second row */
        position: absolute;
        top: 40px; /* adjust this value based on the height of your links */
        right: 0;
        padding-right: 20px;
      }
      .my-link-2 {
        margin-left: 10px;
      }
")))

(defun tex2html-add-org-links (&optional file-name)
  "Add source and home links to an Org-generated HTML buffer."
  (interactive)
  (goto-char (point-min))
  (when-let* ((style-beg (re-search-forward "<style\\(?:[[:space:]][^>]*\\)?>" nil t))
              (body-beg (search-forward "<body>" nil t))
              (base-filename
               (file-name-nondirectory (file-name-sans-extension
                                        (or file-name
                                            (buffer-file-name))))))
    (goto-char body-beg)
    (let* ((repo (tex2html-config-get '("site" "githubRepository")))
           (branch (tex2html-config-get '("site" "sourceBranch") "main"))
           (history-link
            (if (and repo (not (string-empty-p repo)))
                (format
                 "      <a href=\"https://github.com/%s/commits/%s/%s.org\" class=\"my-link\">history</a>\n"
                 (xml-escape-string repo) (xml-escape-string branch)
                 (url-hexify-string base-filename))
              "")))
      (insert
       (format "
    <div class=\"my-links-container\">
%s
      <a href=\"%s.org\" class=\"my-link\">org</a>
%s
      <a href=\".\" class=\"my-link\">home</a>
    </div>"
               (czm/format-git-time-string
                (shell-command-to-string
                 (concat "git log -1 --format=%aI -- "
                         (shell-quote-argument (concat base-filename ".org")))))
               (url-hexify-string base-filename)
               history-link)))
    (goto-char style-beg)
    (insert "
      .my-links-container {
        position: absolute;
        top: 0;
        right: 0;
        padding-right: 20px;
        padding-top: 10px;
      }
      .my-link {
        margin-left: 10px;
      }
")))

(defvar tex2html-active-modules nil
  "Hash table of active module options during TeX or index postprocessing.")

(defvar tex2html-source-file nil
  "TeX source basename during file postprocessing.")

(defun tex2html--read-json-object (file)
  "Read FILE while preserving JSON object and array types."
  (when (file-readable-p file)
    (with-temp-buffer
      (insert-file-contents file)
      (json-parse-buffer :null-object nil :false-object :json-false))))

(defun tex2html--matches-document-p (patterns source)
  "Whether any case-sensitive glob in PATTERNS matches SOURCE."
  (let ((case-fold-search nil))
    (seq-some (lambda (pattern)
                (string-match-p (wildcard-to-regexp pattern) source))
              patterns)))

(defun tex2html--module-active-p (manifest options source)
  "Whether MANIFEST and its OPTIONS enable the module for SOURCE."
  (let ((documents (gethash "documents" options 'absent)))
    (if (eq documents 'absent)
        (not (eq (gethash "requiresDocuments" manifest) t))
      (and (vectorp documents)
           (tex2html--matches-document-p documents source)))))

(defun tex2html--discussion-options (options source)
  "Resolve the first matching discussion override in OPTIONS for SOURCE."
  (when-let* ((overrides (and options (gethash "overrides" options))))
    (remhash "overrides" options)
    (when-let* (source
                (override (seq-find (lambda (item)
                                      (tex2html--matches-document-p (gethash "documents" item) source))
                                    overrides)))
      (dolist (key '("repo" "repoId" "category" "categoryId" "termPrefix" "pageTerm"))
        (when-let* ((value (gethash key override)))
          (puthash key value options))))))

(defun tex2html--module-manifests (config source)
  "Return manifests for SOURCE and record their active options from CONFIG.
If SOURCE is nil, select modules that opt into the index."
  (let ((modules (gethash "modules" config)) manifests)
    (when (hash-table-p modules)
      (dolist (name (sort (hash-table-keys modules) #'string<))
        (let* ((options (gethash name modules))
               (file (expand-file-name (concat name "/module.json")
                                       tex2html-modules-directory))
               (manifest (tex2html--read-json-object file)))
          (when (and manifest (hash-table-p options)
                     (if source
                         (and (not (eq (gethash "indexOnly" manifest) t))
                              (tex2html--module-active-p manifest options source))
                       (eq (gethash "index" manifest) t)))
            (pcase name
              ("comments" (tex2html--discussion-options options source))
              ("exercises" (tex2html--discussion-options (gethash "shared" options) source)))
            (puthash name options tex2html-active-modules)
            (push (cons name manifest) manifests)))))
    (nreverse manifests)))

(defun tex2html--load-site-elisp ()
  "Load site extensions listed in build.elisp from the content root."
  (dolist (file (tex2html-config-get '("build" "elisp")))
    (load (expand-file-name file) nil t t)))

(defun tex2html--load-module-hooks (manifests)
  "Load active module elisp from MANIFESTS and return its hook functions."
  (let (tex2html-postprocess-html-functions)
    (dolist (module manifests)
      (when-let* ((file (gethash "elisp" (cdr module))))
        (load (expand-file-name (concat (car module) "/" file)
                                tex2html-modules-directory)
              nil t t)))
    tex2html-postprocess-html-functions))

(defun tex2html--site-id (config)
  "Return the storage namespace for CONFIG."
  (let ((site (gethash "site" config)))
    (cl-labels ((nonempty (value)
                  (and (stringp value) (not (string-empty-p value)) value)))
      (or (when (hash-table-p site)
            (or (nonempty (gethash "id" site))
                (when-let* ((repo (nonempty (gethash "githubRepository" site))))
                  (nonempty (file-name-nondirectory (directory-file-name repo))))
                (when-let* ((title (nonempty (gethash "title" site))))
                  (nonempty
                   (string-trim (replace-regexp-in-string "[^a-z0-9]+" "-" (downcase title))
                                "-" "-")))))
          "tex-site"))))

(defun tex2html--inject-module-assets (config manifests)
  "Publish page configuration and inject assets for active MANIFESTS."
  (tex2html-insert-head
   "<script type=\"application/json\" id=\"tex-site-config\">"
   (tex2html--script-json
    (let* ((site (gethash "site" config))
           (title (and (hash-table-p site) (gethash "title" site))))
      (list (cons "site" (cons (cons "id" (tex2html--site-id config))
                              (when (stringp title) (list (cons "title" title)))))
            (cons "modules" tex2html-active-modules))))
   "</script>\n")
  (dolist (module manifests)
    (seq-doseq (asset (gethash "assets" (cdr module)))
      (tex2html--insert-asset (concat "tex-site/" (car module) "/" asset)))))

(defun tex2html--insert-asset (file)
  "Link site-relative CSS or JavaScript FILE in the current HTML head."
  (let ((url (mapconcat #'url-hexify-string (split-string file "/") "/")))
    (pcase (file-name-extension file)
      ("css" (tex2html-insert-head "<link rel=\"stylesheet\" href=\"" url "\">\n"))
      ("js" (tex2html-insert-head "<script src=\"" url "\" defer></script>\n")))))

(defun tex2html-postprocess-file (html-file tex-file)
  "Postprocess standalone Pandoc HTML-FILE for TEX-FILE in the content root.
Run core steps, site and module hooks, and then inject active assets."
  (let* ((tex2html-source-file (file-name-nondirectory tex-file))
         (tex2html-active-modules (make-hash-table :test 'equal))
         (config (or (tex2html--read-json-object tex2html-config-file)
                     (make-hash-table :test 'equal)))
         (manifests (tex2html--module-manifests config tex2html-source-file))
         (module-hooks (tex2html--load-module-hooks manifests))
         (tex2html-postprocess-html-functions tex2html-postprocess-html-functions)
         (aux-file (concat (file-name-sans-extension tex-file) ".aux")))
    (tex2html--load-site-elisp)
    (with-temp-buffer
      (insert-file-contents html-file)
      (tex2html-add-style-to-html-head)
      (tex2html-insert-head "<meta name=\"tex-site:source\" content=\""
                             (xml-escape-string tex2html-source-file) "\">\n")
      (tex2html-add-comment-script)
      (tex2html-add-tex-pdf-links tex-file)
      (let ((tex2html-postprocess-html-functions
             (append tex2html-postprocess-html-functions module-hooks)))
        (tex2html-postprocess-html-buffer aux-file nil tex-file))
      (tex2html--inject-module-assets config manifests)
      (when-let* ((site (gethash "site" config)))
        (seq-doseq (asset (gethash "assets" site))
          (tex2html--insert-asset asset)))
      (write-region nil nil html-file nil 'silent))))

(defun tex2html-convert-file (&optional filename out-dir out-filename)
  "Convert LaTeX FILENAME, defaulting to the current buffer, into HTML.
OUT-DIR and OUT-FILENAME override the default HTML file location."
  (interactive)
  (setq filename (or filename (buffer-file-name (buffer-base-buffer))
                     (buffer-file-name) (user-error "No LaTeX file specified")))
  (unless (equal (file-name-extension filename) "tex")
    (user-error "File is not a LaTeX (.tex) file"))
  (let* ((source (expand-file-name filename))
         (aux (concat (file-name-sans-extension source) ".aux"))
         (output (expand-file-name (or out-filename (concat (file-name-base source) ".html"))
                                   (or out-dir (file-name-directory source))))
         (default-directory (file-name-directory source)))
    (unless (file-exists-p aux)
      (error "Associated .aux file does not exist"))
    (when (file-newer-than-file-p source aux)
      (message "Warning: .aux file is older than .tex file"))
    (let ((status (call-process (expand-file-name "convert.sh" tex2html-engine-directory)
                                nil "*tex2html output*" t
                                (file-name-nondirectory source) output)))
      (unless (equal 0 status)
        (error "Conversion failed (%s), see *tex2html output*" status)))
    output))

(defun tex2html--org-progress (source)
  "Annotate links on an Org progress page selected by SOURCE basename."
  (let* ((config (tex2html--read-json-object tex2html-config-file))
         (modules (and config (gethash "modules" config)))
         (options (and modules (gethash "exercises" modules))))
    (when (and options (tex2html--matches-document-p (gethash "progressPages" options) source))
      (let* ((tex2html-source-file source)
             (tex2html-active-modules (make-hash-table :test 'equal))
             (manifests (list (cons "exercises" (tex2html--read-json-object
                                                 (expand-file-name "exercises/module.json"
                                                                   tex2html-modules-directory))))))
        (puthash "indexPanel" :json-false options)
        (remhash "shared" options)
        (puthash "exercises" options tex2html-active-modules)
        (tex2html--load-module-hooks manifests)
        (tex2html-exercises-index-annotate)
        (tex2html--inject-module-assets config manifests)))))

(defun tex2html-convert-org-file (&optional filename out-dir out-filename macro-file)
  "Export an Org note FILENAME to HTML and apply site postprocessing.
Prepend MACRO-FILE to Org's temporary export copy when supplied."
  (interactive)
  (unless filename
    (setq filename (or (buffer-file-name (buffer-base-buffer))
                       (buffer-file-name))))
  (unless filename
    (error "No Org file specified and current buffer does not seem to be associated with a file"))
  (unless (string= (file-name-extension filename) "org")
    (error "File is not an Org (.org) file"))
  (unless out-dir
    (setq out-dir (file-name-directory filename)))
  (unless out-filename
    (setq out-filename (concat (file-name-base filename) ".html")))
  (let* ((source (expand-file-name filename))
         (output-file (expand-file-name out-filename out-dir))
         (default-directory (file-name-directory source))
         (org-html-validation-link nil))
    (with-current-buffer (find-file-noselect source)
      (let ((org-export-before-processing-hook org-export-before-processing-hook))
        (when macro-file
          (push (lambda (_backend)
                  (goto-char (point-min))
                  (insert-file-contents macro-file))
                org-export-before-processing-hook))
        (org-export-to-file 'html output-file nil nil nil nil nil)))
    (with-temp-buffer
      (insert-file-contents output-file)
      (tex2html-add-style-to-html-head)
      (tex2html-add-comment-script)
      (tex2html-add-org-links source)
      (tex2html--org-progress (file-name-nondirectory source))
      (write-region nil nil output-file nil 'silent))))

(defun tex2html-process-directory (&optional directory)
  "Converts and processes tex files in DIRECTORY.
Uses pandoc and then applies some postprocessing.  The file
config.json is expected to contain configuration options, such as
which files to exclude.  This function looks at every .tex file
in DIRECTORY that is not in the exclude list provided by
config.json.  It then operates in two passes.

In the first pass, for each .tex file that was modified more
recently than the corresponding .pdf file (or for which no .pdf
file exists), it runs latexmk to fully compile the .tex file.

In the second pass, for each .tex file that was modified more
recently than the corresponding .html file (or for which no .html
file exists), it calls tex2html-convert-file to convert the .tex
file to .html and apply postprocessing."
  (interactive "D")
  (unless directory
    (setq directory default-directory))
  (let ((default-directory directory))
    (let* ((exclude-list (tex2html-exclude-from-config directory))
           (files (directory-files directory t "\\.tex$"))
           (files
            (cl-remove-if
             (lambda (file)
               (or (member (file-name-nondirectory file) exclude-list)
                   (member (file-name-sans-extension
                            (file-name-nondirectory file))
                           exclude-list)))
             files))
           (files-with-old-pdf
            (cl-remove-if
             (lambda (file)
               (let ((pdffile
                      (concat (file-name-sans-extension file) ".pdf")))
                 (and (file-exists-p pdffile)
                      (time-less-p (nth 5 (file-attributes file))
                                   (nth 5 (file-attributes pdffile))))))
             files))
           (files-with-old-html
            (cl-remove-if
             (lambda (file)
               (let ((htmlfile
                      (concat (file-name-sans-extension file) ".html")))
                 (and (file-exists-p htmlfile)
                      (time-less-p (nth 5 (file-attributes file))
                                   (nth 5 (file-attributes htmlfile))))))
             files)))
      (dolist (file files-with-old-pdf)
        (let ((status (call-process (expand-file-name "compile.sh" tex2html-engine-directory)
                                    nil "*latexmk output*" t file)))
          (unless (equal 0 status)
            (error "latexmk failed (%s), see *latexmk output*" status))))
      (dolist (file files-with-old-html)
        (message "Converting %s to html: " file)
        (tex2html-convert-file file))
      (message "Done processing %d files" (length files)))))


(defun czm/format-git-time-string (str)
  (if (< (length str) 19)
      ""
    (let ((substr (substring str 0 19)))
      (replace-regexp-in-string "T" " " substr))))

(defun tex2html-detex (s)
  "Convert common TeX accents and ligatures in S to unicode.
Math ($...$) is left intact for MathJax to render client-side."
  (if (not s) s
    (require 'ucs-normalize)
    (let ((accents '((?' . #x301) (?` . #x300) (?\" . #x308) (?^ . #x302)
                     (?~ . #x303) (?= . #x304) (?. . #x307)))
          (cedilla #x327))
      (with-temp-buffer
        (insert s)
        ;; \'e, \'{e}, \"u, ... -> letter + combining accent
        (goto-char (point-min))
        (while (re-search-forward
                "\\\\\\([\"'`^~=.]\\)\\(?:{\\([A-Za-z]\\)}\\|\\([A-Za-z]\\)\\)" nil t)
          (let ((acc (string-to-char (match-string 1)))
                (ch (or (match-string 2) (match-string 3))))
            (replace-match (concat ch (string (cdr (assq acc accents)))) t t)))
        ;; \c{c} -> c + combining cedilla
        (goto-char (point-min))
        (while (re-search-forward "\\\\c{\\([A-Za-z]\\)}" nil t)
          (replace-match (concat (match-string 1) (string cedilla)) t t))
        ;; ligatures, special letters, dashes, quotes
        (dolist (pair '(("\\\\ss\\_>" . "ß") ("\\\\ae\\_>" . "æ") ("\\\\AE\\_>" . "Æ")
                        ("\\\\o\\_>" . "ø") ("\\\\O\\_>" . "Ø")
                        ("\\\\aa\\_>" . "å") ("\\\\AA\\_>" . "Å")
                        ("\\\\l\\_>" . "ł") ("\\\\L\\_>" . "Ł")
                        ("---" . "—") ("--" . "–")
                        ("``" . "“") ("''" . "”")))
          (goto-char (point-min))
          (while (re-search-forward (car pair) nil t)
            (replace-match (cdr pair) t t)))
        (ucs-normalize-NFC-string (buffer-string))))))

(defun tex2html--escaped-position-p (s pos)
  "Return non-nil when character POS in S is escaped by backslashes."
  (let ((count 0)
        (i (1- pos)))
    (while (and (>= i 0) (= (aref s i) ?\\))
      (setq count (1+ count))
      (setq i (1- i)))
    (= 1 (% count 2))))

(defun tex2html--strip-tex-comment (line)
  "Strip an unescaped TeX comment from LINE."
  (let ((i 0)
        pos)
    (while (and (< i (length line)) (not pos))
      (when (and (= (aref line i) ?%)
                 (not (tex2html--escaped-position-p line i)))
        (setq pos i))
      (setq i (1+ i)))
    (if pos (substring line 0 pos) line)))

(defun tex2html--tex-file-lines (filename)
  "Return comment-stripped lines from FILENAME."
  (with-temp-buffer
    (insert-file-contents filename)
    (mapcar #'tex2html--strip-tex-comment
            (split-string (buffer-string) "\n"))))

(defun tex2html--hash-keys (hash)
  "Return keys from HASH."
  (let (keys)
    (maphash (lambda (key _value) (push key keys)) hash)
    keys))

(defun tex2html--source-labels (tex-file)
  "Return labels declared in TEX-FILE."
  (let (labels)
    (when (file-exists-p tex-file)
      (dolist (line (tex2html--tex-file-lines tex-file))
        (with-temp-buffer
          (insert line)
          (goto-char (point-min))
          (while (re-search-forward "\\\\label{\\([^}]+\\)}" nil t)
            (push (match-string 1) labels)))))
    labels))

(defvar tex2html--document-labels nil
  "Hash table from TeX file to its labels, while a link check runs.")

(defun tex2html--labels-for-document (tex-file)
  "Return a hash table of labels known for TEX-FILE.
Labels are read from both source and the corresponding aux file when
available.  During a link check, the table is shared: do not modify it."
  (or (and tex2html--document-labels
           (gethash tex-file tex2html--document-labels))
      (let ((labels (make-hash-table :test 'equal))
            (aux-file (concat (file-name-sans-extension tex-file) ".aux")))
        (dolist (label (tex2html--source-labels tex-file))
          (puthash label t labels))
        (when (file-exists-p aux-file)
          (dolist (label (tex2html--hash-keys (tex2html-label-number-hash-table aux-file)))
            (puthash label t labels)))
        (when tex2html--document-labels
          (puthash tex-file labels tex2html--document-labels))
        labels)))

(defun tex2html--external-documents-in-file (tex-file)
  "Return external-document plists declared in TEX-FILE."
  (with-temp-buffer
    (insert-file-contents tex-file)
    (tex2html-collect-external-documents-in-tex-buffer)))

(defun tex2html--reference-labels (tex-file)
  "Return reference plists from TEX-FILE.
Each plist contains `:file', `:line', `:command', and `:label'."
  (let (references
        (line-number 0))
    (dolist (line (tex2html--tex-file-lines tex-file))
      (setq line-number (1+ line-number))
      (with-temp-buffer
        (insert line)
        (goto-char (point-min))
        (while (re-search-forward
                "\\\\\\(eqref\\|ref\\|autoref\\|pageref\\|cref\\|Cref\\)\\*?\\(?:\\[[^]]*\\]\\)?{\\([^}]+\\)}"
                nil t)
          (let ((command (match-string 1)))
            (dolist (label (split-string (match-string 2) "," t "[[:space:]\n\r]+"))
              (push (list :file tex-file
                          :line line-number
                          :command command
                          :label label)
                    references))))))
    (nreverse references)))

(defun tex2html-link-check-issues (&optional directory)
  "Return a list of TeX cross-reference issues in DIRECTORY."
  (let ((default-directory (or directory default-directory))
        ;; Each note's labels are read once, however many notes import it.
        (tex2html--document-labels (make-hash-table :test 'equal))
        issues)
    (dolist (tex-file (tex2html-buildable-tex-files default-directory))
      (let* ((available-labels (copy-hash-table
                                (tex2html--labels-for-document tex-file)))
             (aux-file (concat (file-name-sans-extension tex-file) ".aux")))
        (unless (file-exists-p aux-file)
          (push (format "%s: missing own aux file %s" tex-file aux-file)
                issues))
        (dolist (document (tex2html--external-documents-in-file tex-file))
          (let* ((prefix (plist-get document :prefix))
                 (external-tex (plist-get document :tex))
                 (external-aux (plist-get document :aux))
                 (external-labels (tex2html--labels-for-document external-tex)))
            (unless (file-exists-p external-aux)
              (push (format "%s: missing external aux %s from \\externaldocument{%s}"
                            tex-file external-aux (plist-get document :stem))
                    issues))
            (maphash
             (lambda (label _value)
               (puthash (concat prefix label) t available-labels))
             external-labels)))
        (dolist (reference (tex2html--reference-labels tex-file))
          (unless (gethash (plist-get reference :label) available-labels)
            (push (format "%s:%s: dangling \\%s{%s}"
                          (plist-get reference :file)
                          (plist-get reference :line)
                          (plist-get reference :command)
                          (plist-get reference :label))
                  issues)))))
    (sort issues #'string<)))

(defun tex2html-check-links (&optional report-file directory)
  "Write a Markdown TeX link-check report to REPORT-FILE.
The check is warning-only; it returns the number of issues found."
  (interactive)
  (let* ((issues (tex2html-link-check-issues directory))
         (report-file (or report-file "link-check-report.md")))
    (with-temp-file report-file
      (insert "# TeX Link Check\n\n")
      (if issues
          (progn
            (insert (format "%d issue(s) found.\n\n" (length issues)))
            (dolist (issue issues)
              (insert (format "- %s\n" issue))))
        (insert "No issues found.\n")))
    (dolist (issue issues)
      (message "Warning: %s" issue))
    (length issues)))

(defun tex2html--tex-title-and-abstract (filename)
  "Return (TITLE . ABSTRACT) parsed from TeX FILENAME."
  (with-temp-buffer
    (insert-file-contents filename)
    (goto-char (point-min))
    (let ((title (if (re-search-forward "\\\\title\\(\\[.*?\\]\\)?{\\(.*?\\)}" nil t)
                     (match-string 2)
                   filename))
          abstract)
      (goto-char (point-min))
      (when (re-search-forward "\\\\begin{abstract}[[:space:]]+" nil t)
        (let ((beg (match-end 0)))
          (when (re-search-forward "[[:space:]]+\\\\end{abstract}" nil t)
            (setq abstract
                  (buffer-substring-no-properties beg (match-beginning 0))))))
      (cons title abstract))))

(defun tex2html--org-keyword (filename keyword)
  "Return Org KEYWORD value from FILENAME, or nil."
  (with-temp-buffer
    (insert-file-contents filename)
    (goto-char (point-min))
    (when (re-search-forward
           (format "^#\\+%s:[[:space:]]*\\(.*\\)$" (regexp-quote keyword))
           nil t)
      (string-trim (match-string 1)))))

(defun tex2html--listing-entry (filename type)
  "Return a listing entry for FILENAME of TYPE."
  (let* ((dates (with-temp-buffer
                  (when (eq 0 (call-process "git" nil '(t nil) nil
                                           "--literal-pathspecs" "log"
                                           "--format=%aI" "--" filename))
                    (split-string (buffer-string) "\n" t))))
         (created (czm/format-git-time-string (car (last dates))))
         (modified (czm/format-git-time-string (car dates)))
         (base (file-name-sans-extension filename))
         title abstract source pdf)
    (pcase type
      ("tex"
       (let ((metadata (tex2html--tex-title-and-abstract filename)))
         (setq title (car metadata)
               abstract (cdr metadata)
               source filename
               pdf (concat base ".pdf"))))
      ("org"
       (setq title (or (tex2html--org-keyword filename "TITLE") filename)
             abstract (tex2html--org-keyword filename "DESCRIPTION")
             source filename)))
    `((title . ,(tex2html-detex title))
      (abstract . ,(tex2html-detex abstract))
      (dateCreated . ,created)
      (dateModified . ,modified)
      (file . ,base)
      (type . ,type)
      (source . ,source)
      (pdf . ,pdf))))

(defvar tex2html-index-listing-entry-functions nil
  "Functions that receive and return a listing entry alist.")

(defun tex2html--index-listing-entry (filename type)
  "Collect listing fields for FILENAME of TYPE, then apply index extensions."
  (let ((entry (tex2html--listing-entry filename type)))
    (dolist (function tex2html-index-listing-entry-functions)
      (setq entry (funcall function entry)))
    entry))

(defun populate-listing-json ()
  (interactive)
  (let* ((data-file "listing.json")
         (tex-files (tex2html-buildable-tex-files))
         (org-files (tex2html-buildable-org-files))
         (data-list (append
                     (mapcar (lambda (filename)
                               (tex2html--index-listing-entry filename "tex"))
                             tex-files)
                     (mapcar (lambda (filename)
                               (tex2html--index-listing-entry filename "org"))
                             org-files))))
    (with-temp-file data-file
      (insert (json-encode (vconcat data-list))))))

(defvar tex2html-index-export-options nil
  "Additional Org HTML export options for the site index.")

(defvar tex2html-index-postprocess-html-functions nil
  "Functions that annotate the exported index HTML in its buffer.")

(defun tex2html--fill-index-header ()
  "Fill the engine template's title, author and email from config.json.
A site's own index.org is used as written."
  (dolist (field '(("TITLE" . "title") ("AUTHOR" . "author") ("EMAIL" . "email")))
    (let ((value (tex2html-config-get (list "site" (cdr field)))))
      (when (and (stringp value) (not (string-empty-p value)))
        (goto-char (point-min))
        (when (re-search-forward (format "^#\\+%s:.*$" (car field)) nil t)
          (replace-match (format "#+%s: %s" (car field) value) t t))))))

(defun tex2html-make-index (&optional macro-file)
  "Write listing.json and export index.html in the content directory.
Prepend the generated Org definitions in MACRO-FILE, when supplied."
  (interactive)
  (let* ((tex2html-postprocess-html-functions tex2html-postprocess-html-functions)
         (tex2html-index-listing-entry-functions tex2html-index-listing-entry-functions)
         (tex2html-index-postprocess-html-functions tex2html-index-postprocess-html-functions)
         (tex2html-index-export-options tex2html-index-export-options)
         (org-html-validation-link nil)
         (config (tex2html--read-json-object tex2html-config-file))
         (tex2html-active-modules (make-hash-table :test 'equal))
         (manifests (and config (tex2html--module-manifests config nil)))
         (template (if (file-readable-p "index.org")
                       "index.org"
                     (expand-file-name "index.org" tex2html-engine-directory))))
    (tex2html--load-module-hooks manifests)
    (populate-listing-json)
    (tex2html--load-site-elisp)
    (with-temp-buffer
      (insert-file-contents template)
      (unless (equal template "index.org")
        (tex2html--fill-index-header))
      (when macro-file
        ;; Org prefers the first definition, including definitions in includes.
        (goto-char (point-min))
        (insert-file-contents macro-file))
      (setq buffer-file-name (expand-file-name "index.org"))
      (org-mode)
      (org-export-to-file 'html "index.html" nil nil nil nil
                          tex2html-index-export-options))
    (with-temp-buffer
      (insert-file-contents "index.html")
      (tex2html-add-style-to-html-head)
      (run-hooks 'tex2html-index-postprocess-html-functions)
      (when manifests (tex2html--inject-module-assets config manifests))
      (write-region nil nil "index.html" nil 'silent))))

(require 'org)
(org-link-set-parameters
 "tex-html"
 :follow (lambda (path)
           (browse-url (format "%s.html" path)))
 :export (lambda (path _desc backend)
           (let* ((json-array-type 'list)
                  (json-object-type 'plist)
                  (data (json-read-file "listing.json"))
                  (entry (cl-find-if
                          (lambda (e) (string= (plist-get e :file) path))
                          data))
                  (title (plist-get entry :title)))
             (cond ((eq backend 'html)
                    (format "<a href=\"%s.html\">%s</a>" path title))))))


(provide 'tex2html)
;;; tex2html.el ends here
