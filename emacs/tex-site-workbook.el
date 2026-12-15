;;; tex-site-workbook.el --- Work through tex-site exercise workbooks  -*- lexical-binding: t; -*-

;; Copyright (C) 2026  Paul D. Nelson

;; Author: Paul D. Nelson <ultrono@gmail.com>
;; Maintainer: Paul D. Nelson <ultrono@gmail.com>
;; Version: 0.2
;; URL: https://github.com/ultronozm/tex-site
;; Package-Requires: ((emacs "29.1"))
;; Keywords: tex, files

;; This program is free software; you can redistribute it and/or modify
;; it under the terms of the GNU General Public License as published by
;; the Free Software Foundation, either version 3 of the License, or
;; (at your option) any later version.

;; This program is distributed in the hope that it will be useful,
;; but WITHOUT ANY WARRANTY; without even the implied warranty of
;; MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
;; GNU General Public License for more details.

;; You should have received a copy of the GNU General Public License
;; along with this program.  If not, see <https://www.gnu.org/licenses/>.

;;; Commentary:

;; Tools for working through a tex-site workbook, such as GRH via
;; exercises, from a checkout of its repository.  A workbook is a
;; directory with a guide (the one file named *__guide.org), sheets
;; named *__workbook.tex, chapters.tex and config.json, as described in
;; tex-site's docs/workbook.md.  List your checkouts in
;; `tex-site-workbook-directories':
;;
;;   (add-to-list 'load-path "~/work/tex-site/emacs")
;;   (autoload 'tex-site-workbook "tex-site-workbook" nil t)
;;   (autoload 'tex-site-workbook-solutions-mode "tex-site-workbook" nil t)
;;   (setq tex-site-workbook-directories
;;         '("~/work/grh-workbook/" "~/work/erh-workbook/"))
;;   (with-eval-after-load 'tex-site-workbook
;;     (keymap-set tex-site-workbook-solutions-mode-map "C-c h"
;;                 tex-site-workbook-command-map))
;;
;; Without a checkout of tex-site, `package-vc-install' fetches it:
;;
;;   (package-vc-install
;;    '(tex-site-workbook :url "https://github.com/ultronozm/tex-site"
;;                        :lisp-dir "emacs"))
;;
;; Each command works on the current buffer's workbook: the one whose
;; index it shows, the one containing its file, the one named by the
;; file-local variable `tex-site-workbook-directory', or the only one
;; listed.  Otherwise the command asks once and the buffer remembers the
;; answer.  The title, site URL and referee instruction come from the
;; workbook's config.json.
;;
;; M-x tex-site-workbook lists the sheets in reading order, from the Org
;; guide; with a prefix argument it asks which workbook.  There RET
;; opens a sheet's PDF (offering to download it from the site), t its
;; TeX source, w its HTML page, and s jumps to a section or problem in
;; the source; n/p and M-n/M-p move by sheet and part, d toggles
;; descriptions and / jumps to a sheet by title.
;;
;; Solutions are written in a TeX file of your own, in blocks
;;
;;   \begin{solution}[5.3.9 pr:height-rational] ... \end{solution}
;;
;; tagged by the problem's number and label.  Labels repeat across
;; sheets; the number picks among sheets sharing one.  In that file,
;; turn on `tex-site-workbook-solutions-mode' and use the commands of
;; `tex-site-workbook-command-map':
;;
;; - `tex-site-workbook-solution-insert' inserts a problem's statement,
;;   with the sheet's macros expanded and references numbered, and an
;;   empty solution block.
;; - `tex-site-workbook-solution-send' puts the solution at point into
;;   the prompt of a grader: an agent-shell session started in the
;;   workbook, which reads the problem from the sources and referees
;;   the solution.  Later solutions to the same problem go as revisions.
;; - `tex-site-workbook-ask' starts a question about any labeled item.
;; - `tex-site-workbook-jump' visits the source of any labeled item.
;;
;; Items are read with completion; the default is the problem at point,
;; else a problem number or site URL in the clipboard.  The grader needs
;; the agent-shell package; `tex-site-workbook-grader-config' chooses its
;; agent.

;;; Code:

(require 'cl-lib)
(require 'rx)
(require 'seq)
(require 'subr-x)

(declare-function agent-shell--start "agent-shell")
(declare-function agent-shell-insert "agent-shell")
(declare-function agent-shell-select-config "agent-shell")
(declare-function json-read-file "json")
(declare-function xref-push-marker-stack "xref")
(declare-function url-unhex-string "url-util")

(defgroup tex-site-workbook nil
  "Work through tex-site exercise workbooks."
  :group 'applications)

(defcustom tex-site-workbook-directories nil
  "Checkouts of workbook repositories.
Each is a directory containing a workbook's guide, sheet sources
and config.json."
  :type '(repeat directory))

(defcustom tex-site-workbook-cache-directory
  (expand-file-name "tex-site-workbook/" user-emacs-directory)
  "Directory for PDFs downloaded from workbook sites.
Each workbook's PDFs go in a subdirectory named by its site id."
  :type 'directory)

(defcustom tex-site-workbook-show-descriptions t
  "Whether sheet descriptions are initially visible."
  :type 'boolean)

(defcustom tex-site-workbook-grader-config nil
  "Agent-shell configuration for the grader, or a function returning one.
For example, `agent-shell-anthropic-make-claude-code-config'.  If nil,
choose the agent with `agent-shell-select-config' when the grader
starts."
  :type '(choice (const :tag "Choose when starting" nil)
                 (function :tag "Function returning a configuration")
                 (sexp :tag "Configuration")))

(defcustom tex-site-workbook-grader-instructions
  "Write inline math as \\(...\\) and displays as \\[...\\], never with \
dollar signs."
  "Instructions added to each new request to the grader, or nil."
  :type '(choice (const :tag "None" nil) string))

(defcustom tex-site-workbook-grader-setup-hook nil
  "Hook run in the grader's agent-shell buffer after it starts."
  :type 'hook)

;;;; Choosing a workbook

(defun tex-site-workbook--known-p (directory)
  "Return non-nil if DIRECTORY is one of `tex-site-workbook-directories'."
  (and (stringp directory)
       (member (file-name-as-directory (expand-file-name directory))
               (mapcar (lambda (d) (file-name-as-directory (expand-file-name d)))
                       tex-site-workbook-directories))))

(defvar-local tex-site-workbook-directory nil
  "The current buffer's workbook directory, or nil to infer it.
Set it as a file-local variable in a file of solutions kept outside
the workbook.  It is safe only for directories listed in
`tex-site-workbook-directories'.")
(put 'tex-site-workbook-directory 'safe-local-variable
     #'tex-site-workbook--known-p)

(defvar tex-site-workbook--configs (make-hash-table :test #'equal)
  "Map from a workbook directory to (MODIFICATION-TIME . CONFIG).")

(defun tex-site-workbook--config (directory)
  "Return the parsed config.json of the workbook in DIRECTORY, cached."
  (require 'json)
  (let* ((file (expand-file-name "config.json" directory))
         (time (file-attribute-modification-time (file-attributes file)))
         (cached (gethash directory tex-site-workbook--configs)))
    (unless time
      (user-error "No config.json in %s" directory))
    (if (equal time (car cached))
        (cdr cached)
      (let ((config (json-read-file file)))
        (puthash directory (cons time config) tex-site-workbook--configs)
        config))))

(defun tex-site-workbook--title (directory)
  "Return the site title of the workbook in DIRECTORY."
  (or (let-alist (tex-site-workbook--config directory) .site.title)
      (file-name-nondirectory (directory-file-name directory))))

(defun tex-site-workbook--read-directory ()
  "Read a workbook from `tex-site-workbook-directories'."
  (unless tex-site-workbook-directories
    (user-error "Set `tex-site-workbook-directories' to your workbook checkouts"))
  (let ((choices (mapcar (lambda (d)
                           (let ((d (file-name-as-directory (expand-file-name d))))
                             (cons (format "%s (%s)" (tex-site-workbook--title d)
                                           (abbreviate-file-name d))
                                   d)))
                         tex-site-workbook-directories)))
    (if (null (cdr choices))
        (cdar choices)
      (cdr (assoc (completing-read "Workbook: " choices nil t) choices)))))

(defun tex-site-workbook--current ()
  "Return the current buffer's workbook directory, asking if necessary.
An answer is remembered in the buffer."
  (or (and tex-site-workbook-directory
           (file-name-as-directory (expand-file-name tex-site-workbook-directory)))
      (setq tex-site-workbook-directory
            (or (seq-find (lambda (d) (file-in-directory-p default-directory d))
                          (mapcar (lambda (d)
                                    (file-name-as-directory (expand-file-name d)))
                                  tex-site-workbook-directories))
                (tex-site-workbook--read-directory)))))

(defun tex-site-workbook--url (directory)
  "Return the base URL of the published workbook in DIRECTORY."
  (let-alist (tex-site-workbook--config directory)
    (file-name-as-directory
     (or .modules.chapters.book.siteUrl
         (and .site.githubRepository
              (string-match "\\`\\([^/]+\\)/\\(.+\\)\\'" .site.githubRepository)
              (format "https://%s.github.io/%s/"
                      (match-string 1 .site.githubRepository)
                      (match-string 2 .site.githubRepository)))
         (user-error "No site URL in %s"
                     (expand-file-name "config.json" directory))))))

(defface tex-site-workbook-heading
  '((t :inherit bold))
  "Face for workbook part headings.")

(defun tex-site-workbook--file (name &optional extension)
  "Return the absolute name of workbook file NAME with EXTENSION."
  (expand-file-name (concat name extension) (tex-site-workbook--current)))

(defconst tex-site-workbook--tex-syntax
  (let ((table (make-syntax-table)))
    (modify-syntax-entry ?{ "(}" table)
    (modify-syntax-entry ?} "){" table)
    (dolist (char '(?\" ?\( ?\) ?\[ ?\] ?$ ?%))
      (modify-syntax-entry char "." table))
    table)
  "Syntax table in which only braces group, for reading TeX arguments.")

;;;; The index of sheets

(defun tex-site-workbook--guide ()
  "Return the file name of the current workbook's guide."
  (let ((directory (tex-site-workbook--current)))
    (or (car (directory-files directory t "__guide\\.org\\'"))
        (user-error "No *__guide.org file in %s" directory))))

(defconst tex-site-workbook--heading-regexp
  (rx bol "* " (group (+ nonl)) eol))

(defconst tex-site-workbook--sheet-link
  (rx "[[file:" (group (= 8 digit) "T" (= 6 digit) "--"
                       (+ (not (any "]\n"))) "__workbook")
      ".html]["))

(defconst tex-site-workbook--entry-regexp
  (concat "^-[ \t]+" tex-site-workbook--sheet-link
          (rx (group (+ nonl)) "]]" (* blank)
              (optional (group "\\\\") (* blank)) eol)))

(defconst tex-site-workbook--markup-regexp
  (rx-let ((math (seq "$" (+ (or (seq "\\" nonl) (not (any "$\\\n")))) "$"))
           (edge (or math (not (any "$ \t\n")))))
    (rx (or math
            (seq "[[" (group (+ (not (any "]\n"))))
                 (optional "][" (group (+ (not (any "]\n"))))) "]]")
            (seq (group (or bos (any " \t\n([{\"'")))
                 (group (any "/*_+=~"))
                 (group edge (minimal-match
                              (optional (* (or math (not (any "$\n")))) edge)))
                 (backref 4)
                 (group (or eos (any " \t\n.,!?;:)}]\"'"))))))))

(defun tex-site-workbook--plain-text (text)
  "Remove the guide's Org markup from TEXT, preserving math."
  (save-match-data
    (let ((start 0) pieces)
      (while (string-match tex-site-workbook--markup-regexp text start)
        (push (substring text start (match-beginning 0)) pieces)
        ;; The closing boundary can also introduce the next markup span.
        (setq start (or (match-beginning 6) (match-end 0)))
        (push (cond
               ((match-string 1 text)
                (if-let* ((label (match-string 2 text)))
                    (tex-site-workbook--plain-text label)
                  (match-string 1 text)))
               ((match-string 4 text)
                (concat (match-string 3 text)
                        (tex-site-workbook--plain-text (match-string 5 text))))
               (t (match-string 0 text)))
              pieces))
      (push (substring text start) pieces)
      (apply #'concat (nreverse pieces)))))

(defun tex-site-workbook--read-entry (end)
  "Read the matched sheet entry and its description before END."
  (let ((stem (match-string-no-properties 1))
        (title (tex-site-workbook--plain-text (match-string-no-properties 2)))
        lines)
    (when (match-beginning 3)
      (forward-line 1)
      (while (and (< (point) end)
                  (looking-at (rx (+ blank) (group (not (any " \t\n"))
                                                   (* nonl)))))
        (push (string-trim-right (match-string-no-properties 1)) lines)
        (forward-line 1)))
    (list stem title
          (when lines
            (tex-site-workbook--plain-text (string-join (nreverse lines) " "))))))

(defun tex-site-workbook--read-index ()
  "Return the guide's groups as (HEADING NOTE SHEET...) lists."
  (let ((guide (tex-site-workbook--guide)))
    (with-temp-buffer
      (insert-file-contents guide)
      (let ((case-fold-search nil) groups)
        (let ((end (save-excursion
                     (if (re-search-forward tex-site-workbook--heading-regexp nil t)
                         (match-beginning 0)
                       (point-max)))))
          (when (re-search-forward (concat tex-site-workbook--sheet-link (rx "Overview]]"))
                                   end t)
            (push (list nil nil (list (match-string-no-properties 1) "Overview" nil))
                  groups)))
        (goto-char (point-min))
        (while (re-search-forward tex-site-workbook--heading-regexp nil t)
          (let* ((heading (match-string-no-properties 1))
                 (start (progn (forward-line 1) (point)))
                 (end (save-excursion
                        (if (re-search-forward tex-site-workbook--heading-regexp nil t)
                            (match-beginning 0)
                          (point-max))))
                 first-entry sheets)
            (unless (member heading '("Sources" "Privacy"))
              (while (re-search-forward tex-site-workbook--entry-regexp end t)
                (unless first-entry
                  (setq first-entry (match-beginning 0)))
                (push (tex-site-workbook--read-entry end) sheets)))
            (when sheets
              (let ((note (string-trim (buffer-substring-no-properties start first-entry))))
                (push (cons heading (cons (tex-site-workbook--plain-text note) (nreverse sheets)))
                      groups)))
            (goto-char end)))
        (nreverse groups)))))

(defvar-local tex-site-workbook--sheets nil
  "Alist of (TITLE . POSITION) for the sheets in the index buffer.")

(defvar-local tex-site-workbook--parts nil
  "Imenu entries for the parts in the index buffer.")

(defun tex-site-workbook--insert-prose (text &optional description)
  "Insert TEXT as an indented note, hidden with descriptions if DESCRIPTION."
  (let ((start (point))
        (indent "    "))
    (insert indent (replace-regexp-in-string "\n[ \t]*" " " text) "\n")
    (add-text-properties start (point) (list 'face 'shadow 'wrap-prefix indent))
    (when description
      (put-text-property start (point) 'invisible 'tex-site-workbook-description))))

(defun tex-site-workbook--insert-sheet (sheet)
  "Insert SHEET, a (STEM TITLE DESCRIPTION) list, and return (TITLE . START)."
  (pcase-let ((`(,stem ,title ,description) sheet)
              (start (point)))
    (insert "  " title)
    (unless (file-exists-p (tex-site-workbook--file stem ".pdf"))
      (insert (propertize "  [no checkout PDF]" 'face 'shadow)))
    (insert "\n")
    (when description
      (tex-site-workbook--insert-prose description t))
    (put-text-property start (point) 'tex-site-workbook-sheet stem)
    (cons title start)))

(defun tex-site-workbook--revert (&rest _ignored)
  "Reread the guide into the index buffer, keeping the current sheet."
  (let ((sheet (get-text-property (point) 'tex-site-workbook-sheet))
        (groups (tex-site-workbook--read-index))
        (inhibit-read-only t)
        restored)
    (erase-buffer)
    (setq tex-site-workbook--sheets nil tex-site-workbook--parts nil)
    (pcase-dolist (`(,heading ,note . ,sheets) groups)
      (when (and heading (not (bobp)))
        (insert "\n"))
      (let ((start (point)))
        (when heading
          (insert (propertize heading 'face 'tex-site-workbook-heading) "\n")
          (unless (string-empty-p note)
            (tex-site-workbook--insert-prose note)))
        (let ((items (mapcar #'tex-site-workbook--insert-sheet sheets)))
          (when heading
            (push (cons heading (cons (cons heading start) items))
                  tex-site-workbook--parts))
          (dolist (item items)
            (push item tex-site-workbook--sheets)
            (when (equal sheet (get-text-property (cdr item) 'tex-site-workbook-sheet))
              (setq restored (cdr item)))))))
    (setq tex-site-workbook--sheets (nreverse tex-site-workbook--sheets)
          tex-site-workbook--parts (nreverse tex-site-workbook--parts))
    (goto-char (or restored (point-min)))
    (set-buffer-modified-p nil)
    t))

(defun tex-site-workbook--imenu-index ()
  "Return the index buffer's Imenu index."
  (let ((overview (assoc "Overview" tex-site-workbook--sheets)))
    (copy-tree (if overview (cons overview tex-site-workbook--parts)
                 tex-site-workbook--parts))))

(defun tex-site-workbook--sheet-at-point ()
  "Return the file stem of the sheet at point."
  (or (get-text-property (point) 'tex-site-workbook-sheet)
      (user-error "No workbook sheet at point")))

(defun tex-site-workbook--sheet-url (stem extension)
  "Return the site URL of sheet STEM with EXTENSION."
  (concat (tex-site-workbook--url (tex-site-workbook--current)) stem extension))

(defun tex-site-workbook--pdf ()
  "Return the PDF of the sheet at point, offering to download it."
  (let* ((stem (tex-site-workbook--sheet-at-point))
         (local (tex-site-workbook--file stem ".pdf"))
         (directory (tex-site-workbook--current))
         (cache (file-name-as-directory
                 (expand-file-name
                  (or (let-alist (tex-site-workbook--config directory) .site.id)
                      (file-name-nondirectory (directory-file-name directory)))
                  tex-site-workbook-cache-directory)))
         (cached (expand-file-name (concat stem ".pdf") cache)))
    (cond
     ((file-exists-p local) local)
     ((file-exists-p cached) cached)
     ((y-or-n-p (format "Download %s.pdf? " stem))
      (require 'url)
      (make-directory cache t)
      (let ((temporary (make-temp-file
                        (expand-file-name ".download-" cache))))
        (unwind-protect
            (progn
              (url-copy-file (tex-site-workbook--sheet-url stem ".pdf") temporary t)
              (with-temp-buffer
                (insert-file-contents-literally temporary nil 0 5)
                (unless (looking-at-p "%PDF-")
                  (user-error "The workbook site did not return a PDF")))
              (rename-file temporary cached t)
              cached)
          (when (file-exists-p temporary)
            (delete-file temporary))))))))

(defun tex-site-workbook-open-pdf ()
  "Visit the sheet's PDF, offering to download it if needed."
  (interactive)
  (when-let* ((file (tex-site-workbook--pdf)))
    (find-file file)))

(defun tex-site-workbook-open-pdf-other-window ()
  "Visit the sheet's PDF in another window."
  (interactive)
  (when-let* ((file (tex-site-workbook--pdf)))
    (find-file-other-window file)))

(defun tex-site-workbook-open-source ()
  "Visit the sheet's TeX source."
  (interactive)
  (find-file (tex-site-workbook--file (tex-site-workbook--sheet-at-point) ".tex")))

(defun tex-site-workbook-browse-html ()
  "Open the sheet's HTML page in a browser."
  (interactive)
  (require 'browse-url)
  (browse-url (tex-site-workbook--sheet-url (tex-site-workbook--sheet-at-point) ".html")))

(defun tex-site-workbook--source-index ()
  "Return completion candidates and positions in the current TeX buffer."
  (save-excursion
    (goto-char (point-min))
    (let ((case-fold-search nil) (parse-sexp-lookup-properties nil) entries)
      (while (re-search-forward
              (rx bol (* blank)
                  (or (group "\\section" (optional "*") (* space) "{")
                      (seq (*? (not (any "%\n")))
                           (group "\\label{" (group "pr:" (+ (not (any "}\n")))) "}"))))
              nil t)
        (if (match-beginning 1)
            (let* ((position (match-beginning 1))
                   (open (1- (point)))
                   (end (with-syntax-table tex-site-workbook--tex-syntax
                          (scan-sexps open 1)))
                   (title (buffer-substring-no-properties (1+ open) (1- end))))
              (goto-char end)
              (when (looking-at (rx (* space) "\\label{"
                                    (group "sec:" (+ (not (any "}\n")))) "}"))
                (setq title (format "%s (%s)" title (match-string-no-properties 1))))
              (push (cons title position) entries))
          (push (cons (match-string-no-properties 3) (match-beginning 2)) entries)))
      (nreverse entries))))

(defun tex-site-workbook-jump-to-source ()
  "Choose a section or problem and jump to it in the sheet's TeX source."
  (interactive)
  (let* ((file (tex-site-workbook--file (tex-site-workbook--sheet-at-point) ".tex"))
         (buffer (find-file-noselect file))
         (entries (with-current-buffer buffer (tex-site-workbook--source-index))))
    (unless entries
      (user-error "No sections or problems in this sheet"))
    (let ((choice (completing-read "Section or problem: " entries nil t)))
      (switch-to-buffer buffer)
      (goto-char (cdr (assoc choice entries))))))

(defun tex-site-workbook--move (positions backward unit)
  "Move to the next of POSITIONS, or the previous if BACKWARD.
UNIT names the positions in the error message when there is none."
  (let ((here (line-beginning-position)) destination)
    (dolist (position positions)
      (when (if backward (< position here)
              (and (> position here) (not destination)))
        (setq destination position)))
    (if destination
        (goto-char destination)
      (user-error "No %s %s" (if backward "previous" "next") unit))))

(defun tex-site-workbook-next-sheet ()
  "Move to the next sheet."
  (interactive)
  (tex-site-workbook--move (mapcar #'cdr tex-site-workbook--sheets) nil "sheet"))

(defun tex-site-workbook-previous-sheet ()
  "Move to the previous sheet."
  (interactive)
  (tex-site-workbook--move (mapcar #'cdr tex-site-workbook--sheets) t "sheet"))

(defun tex-site-workbook-next-part ()
  "Move to the next part heading."
  (interactive)
  (tex-site-workbook--move (mapcar #'cdadr tex-site-workbook--parts) nil "part"))

(defun tex-site-workbook-previous-part ()
  "Move to the previous part heading."
  (interactive)
  (tex-site-workbook--move (mapcar #'cdadr tex-site-workbook--parts) t "part"))

(defun tex-site-workbook-toggle-descriptions ()
  "Toggle visibility of the sheet descriptions."
  (interactive)
  (if (memq 'tex-site-workbook-description buffer-invisibility-spec)
      (remove-from-invisibility-spec 'tex-site-workbook-description)
    (add-to-invisibility-spec 'tex-site-workbook-description)))

(defun tex-site-workbook-jump-to-sheet ()
  "Choose a workbook sheet and jump to it in the index."
  (interactive)
  (let ((choice (completing-read "Workbook sheet: " tex-site-workbook--sheets nil t)))
    (goto-char (cdr (assoc choice tex-site-workbook--sheets)))))

(defvar-keymap tex-site-workbook-mode-map
  :doc "Keymap for `tex-site-workbook-mode'."
  "RET" #'tex-site-workbook-open-pdf
  "o" #'tex-site-workbook-open-pdf-other-window
  "t" #'tex-site-workbook-open-source
  "w" #'tex-site-workbook-browse-html
  "s" #'tex-site-workbook-jump-to-source
  "n" #'tex-site-workbook-next-sheet
  "p" #'tex-site-workbook-previous-sheet
  "M-n" #'tex-site-workbook-next-part
  "M-p" #'tex-site-workbook-previous-part
  "d" #'tex-site-workbook-toggle-descriptions
  "/" #'tex-site-workbook-jump-to-sheet
  "g" #'revert-buffer
  "q" #'quit-window)

(define-derived-mode tex-site-workbook-mode special-mode "Workbook"
  "Browse a workbook's parts and exercise sheets.

\\{tex-site-workbook-mode-map}"
  (setq-local word-wrap t
              truncate-lines nil
              buffer-invisibility-spec nil
              revert-buffer-function #'tex-site-workbook--revert
              imenu-create-index-function #'tex-site-workbook--imenu-index
              imenu-auto-rescan t
              outline-regexp "^[^ \t\n]")
  (unless tex-site-workbook-show-descriptions
    (add-to-invisibility-spec 'tex-site-workbook-description)))

;;;###autoload
(defun tex-site-workbook (directory)
  "Open the index of the workbook in DIRECTORY.
Interactively, open the current buffer's workbook, or with a prefix
argument ask which."
  (interactive (list (if current-prefix-arg
                         (tex-site-workbook--read-directory)
                       (tex-site-workbook--current))))
  (let* ((directory (file-name-as-directory (expand-file-name directory)))
         (buffer (get-buffer-create
                  (format "*%s*" (tex-site-workbook--title directory)))))
    (with-current-buffer buffer
      (unless (derived-mode-p 'tex-site-workbook-mode)
        (tex-site-workbook-mode))
      (setq default-directory directory
            tex-site-workbook-directory directory)
      (when (zerop (buffer-size))
        (tex-site-workbook--revert)))
    (pop-to-buffer-same-window buffer)))

;;;; Labeled items

(defvar tex-site-workbook--index-cache (make-hash-table :test #'equal)
  "Map from a workbook directory to a cache key and its index.
The index is the value of `tex-site-workbook--index'.")

(defun tex-site-workbook--number< (m n)
  "Compare item numbers M and N, either of which may be nil."
  (cond ((and m n) (condition-case nil (version< m n)
                     (error (string< m n))))
        (t (and m t))))

(defun tex-site-workbook--scan-sheet (sheet chapter)
  "Scan SHEET (a base name) in chapter CHAPTER, as LaTeX would number it.
The current buffer holds the sheet's source.  Return its labeled
sections, numbered environments and equations, in order, as plists
with :label, :number, :file, :kind (the environment, or \"section\")
and :statement (the body, or the title of a section)."
  (let ((counter (make-hash-table :test #'equal)) ; env -> counter
        (reset (make-hash-table :test #'equal))   ; counter -> per section?
        (value (make-hash-table :test #'equal))   ; counter -> value
        (chapter-prefixed nil)
        (section 0)
        (file (concat sheet ".tex"))
        items)
    (puthash "equation" "equation" counter)
    (puthash "multline" "equation" counter)
    (puthash "equation" t reset)
    (while (re-search-forward
            (concat "^\\\\newtheorem{\\([A-Za-z]+\\)}"
                    "\\(?:\\[\\([A-Za-z]+\\)\\]\\)?{[^}]*}"
                    "\\(\\[section\\]\\)?")
            nil t)
      (let ((env (match-string 1)))
        (puthash env (or (match-string 2) env) counter)
        (when (match-beginning 3) (puthash env t reset))))
    (goto-char (point-min))
    (while (re-search-forward
            "\\\\renewcommand{\\\\the\\([A-Za-z]+\\)}{\\\\thechap\\." nil t)
      (push (match-string 1) chapter-prefixed))
    (goto-char (point-min))
    (with-syntax-table tex-site-workbook--tex-syntax
      (while (re-search-forward
              (concat "^[^%\n]*?\\(?:\\\\section\\(\\*\\)?{"
                      "\\|\\\\begin{\\("
                      (regexp-opt (hash-table-keys counter))
                      "\\)}\\)")
              nil t)
        (if (not (match-beginning 2))
            (unless (match-beginning 1)
              (setq section (1+ section))
              (maphash (lambda (name _) (when (gethash name reset)
                                          (puthash name 0 value)))
                       value)
              (let ((start (point)))
                (backward-char)
                (forward-sexp)
                (when (looking-at "[ \t]*\\\\label{\\([^}]+\\)}")
                  (push (list :label (match-string-no-properties 1)
                              :number (format "%s.%d" chapter section)
                              :file file
                              :kind "section"
                              :statement (buffer-substring-no-properties
                                          start (1- (point))))
                        items))))
          (let* ((env (match-string-no-properties 2))
                 (name (gethash env counter))
                 (n (puthash name (1+ (gethash name value 0)) value))
                 (number (cond ((gethash name reset)
                                (format "%s.%d.%d" chapter section n))
                               ((member name chapter-prefixed)
                                (format "%s.%d" chapter n))
                               (t (number-to-string n))))
                 (end (save-excursion
                        (search-forward (format "\\end{%s}" env) nil t)))
                 (label
                  (save-excursion
                    (when (looking-at "\\[[^]\n]*\\]")
                      (goto-char (match-end 0)))
                    (when (if (member env '("equation" "multline"))
                              (re-search-forward "\\\\label{\\([^}]+\\)}" end t)
                            (looking-at "[ \t\n]*\\\\label{\\([^}]+\\)}"))
                      (match-string-no-properties 1)))))
            (when (and label end)
              (push (list :label label
                          :number number
                          :file file
                          :kind env
                          :statement
                          (string-trim
                           (replace-regexp-in-string
                            "\\\\label{[^}]*}" ""
                            (buffer-substring-no-properties
                             (point) (- end (length env) 6)))))
                    items))))))
    (nreverse items)))

(defun tex-site-workbook--index ()
  "Return (ITEMS . NUMBERS) for the workbook's chapters, cached.
ITEMS are the labeled items, as from `tex-site-workbook--scan-sheet', in
workbook order.  NUMBERS maps (FILE . LABEL) to a number.  Chapter
numbers come from chapters.tex."
  (let* ((directory (tex-site-workbook--current))
         (chapters (tex-site-workbook--file "chapters.tex"))
         (sheets (with-temp-buffer
                   (insert-file-contents chapters)
                   (let (sheets)
                     (while (re-search-forward
                             "chapters@set{\\([^}]+__workbook\\)}{\\([0-9]+\\)}"
                             nil t)
                       (push (cons (match-string 1) (match-string 2)) sheets))
                     (nreverse sheets))))
         (key (mapcar (lambda (f)
                        (file-attribute-modification-time (file-attributes f)))
                      (cons chapters
                            (mapcar (lambda (s) (tex-site-workbook--file (car s) ".tex"))
                                    sheets)))))
    (unless (equal key (car (gethash directory tex-site-workbook--index-cache)))
      (let ((numbers (make-hash-table :test #'equal))
            items)
        (pcase-dolist (`(,sheet . ,chapter) sheets)
          (let ((file (tex-site-workbook--file sheet ".tex")))
            (with-temp-buffer
              (insert-file-contents file)
              (push (tex-site-workbook--scan-sheet sheet chapter) items))))
        (setq items (apply #'append (nreverse items)))
        (dolist (item items)
          (puthash (cons (plist-get item :file) (plist-get item :label))
                   (plist-get item :number) numbers))
        (setq items (sort items (lambda (a b)
                                  (tex-site-workbook--number< (plist-get a :number)
                                                              (plist-get b :number)))))
        (puthash directory (cons key (cons items numbers))
                 tex-site-workbook--index-cache)))
    (cdr (gethash directory tex-site-workbook--index-cache))))

(defun tex-site-workbook--items ()
  "Return the workbook's labeled items; see `tex-site-workbook--index'."
  (car (tex-site-workbook--index)))

(defun tex-site-workbook--problems ()
  "Return the workbook's problems; see `tex-site-workbook--index'."
  (seq-filter (lambda (item) (equal (plist-get item :kind) "problem"))
              (tex-site-workbook--items)))

(defun tex-site-workbook--resolve-refs (text file)
  "Replace \\ref and \\eqref in TEXT, from sheet FILE, by numbers.
References into other sheets go through FILE's \\externaldocument
prefixes.  Unknown targets become their labels."
  (let* ((numbers (cdr (tex-site-workbook--index)))
         (source (tex-site-workbook--file file))
         (prefixes (with-temp-buffer
                     (insert-file-contents source)
                     (let (prefixes)
                       (while (re-search-forward
                               "\\\\externaldocument\\[\\([^]]+\\)\\]{\\([^}]+\\)}"
                               nil t)
                         (push (cons (match-string 1)
                                     (concat (match-string 2) ".tex"))
                               prefixes))
                       prefixes))))
    (replace-regexp-in-string
     "\\\\\\(eq\\)?ref{\\([^}]+\\)}"
     (lambda (match)
       (let* ((eq (match-beginning 1))
              (label (match-string 2 match))
              (prefix (seq-find (lambda (p) (string-prefix-p (car p) label))
                                prefixes))
              (number (if prefix
                          (gethash (cons (cdr prefix)
                                         (substring label (length (car prefix))))
                                   numbers)
                        (gethash (cons file label) numbers)))
              (shown (or number (format "\\textup{%s}" label))))
         (if eq (format "(%s)" shown) shown)))
     text t t)))

(defun tex-site-workbook--find (label &optional number)
  "Return the problem with LABEL, using NUMBER to choose among several.
Ask when NUMBER does not settle it."
  (let ((matches (seq-filter (lambda (p) (equal (plist-get p :label) label))
                             (tex-site-workbook--problems))))
    (cond ((null matches) (user-error "No workbook problem labeled %s" label))
          ((null (cdr matches)) (car matches))
          ((seq-find (lambda (p) (equal (plist-get p :number) number)) matches))
          (t (tex-site-workbook-read-problem matches (format "Which %s? " label))))))

(defun tex-site-workbook--tag (problem)
  "Return the solution-block tag of PROBLEM, such as \"5.3.9 pr:foo\"."
  (string-join (delq nil (list (plist-get problem :number)
                               (plist-get problem :label)))
               " "))

(defun tex-site-workbook--clipboard-item (items)
  "Return the one of ITEMS suggested by the clipboard, or nil.
Accepts a number such as 5.3.9, or a site URL ending in #LABEL."
  (require 'url-util)
  (when-let* ((text (ignore-errors (current-kill 0 t)))
              (text (string-trim (url-unhex-string text))))
    (cond ((string-match-p "\\`[0-9]+\\(?:\\.[0-9]+\\)+\\'" text)
           (seq-find (lambda (p) (equal (plist-get p :number) text)) items))
          ((string-match "/\\([^/#]+__workbook\\)\\.html#\\([^ \t\n#]+\\)\\'"
                         text)
           (let ((file (concat (match-string 1 text) ".tex"))
                 (label (match-string 2 text)))
             (seq-find (lambda (p) (and (equal (plist-get p :file) file)
                                        (equal (plist-get p :label) label)))
                       items))))))

(defun tex-site-workbook--kind-name (item)
  "Return the capitalized kind of ITEM, such as \"Definition\"."
  (let ((kind (plist-get item :kind)))
    (if (equal kind "multline") "Equation" (capitalize kind))))

(defun tex-site-workbook--describe (item)
  "Return a description of ITEM such as \"Definition 39.4.2 (def:gauge)\"."
  (format "%s %s (%s)" (tex-site-workbook--kind-name item) (plist-get item :number)
          (plist-get item :label)))

(defun tex-site-workbook-read-item (&optional items prompt default)
  "Read one of ITEMS (default: all labeled items) and return it.
Prompt with PROMPT.  The default choice is DEFAULT, else what the
clipboard suggests."
  (let* ((items (or items (tex-site-workbook--items)))
         (table (make-hash-table :test #'equal))
         (candidates
          (mapcar (lambda (p)
                    (let ((string
                           (format "%-8s %-11s %-26s %s"
                                   (plist-get p :number)
                                   (tex-site-workbook--kind-name p)
                                   (plist-get p :label)
                                   (truncate-string-to-width
                                    (replace-regexp-in-string
                                     "[ \t\n]+" " " (plist-get p :statement))
                                    100))))
                      (puthash string p table)
                      string))
                  items))
         (suggested (or default (tex-site-workbook--clipboard-item items)))
         (default (seq-find (lambda (c) (eq (gethash c table) suggested))
                            candidates))
         (choice (completing-read
                  (or prompt "Item: ")
                  (lambda (string pred action)
                    (if (eq action 'metadata)
                        '(metadata (display-sort-function . identity))
                      (complete-with-action action candidates string pred)))
                  nil t nil nil default)))
    (or (gethash choice table) (user-error "Nothing chosen"))))

(defun tex-site-workbook-read-problem (&optional problems prompt)
  "Read one of PROBLEMS (default: all problems) and return it.
Prompt with PROMPT."
  (tex-site-workbook-read-item (or problems (tex-site-workbook--problems))
                               (or prompt "Problem: ")))

(defun tex-site-workbook--problem-at-point ()
  "Return the problem of the tagged problem or solution block at point.
Return nil if point is not in such a block."
  (save-excursion
    (let ((pos (point)))
      (end-of-line)
      (when (re-search-backward
             (concat "\\\\begin{\\(problem\\|solution\\)}"
                     "\\[\\(?:\\([0-9.]+\\) +\\)?\\(pr:[^]]+\\)\\]")
             nil t)
        (let ((env (match-string-no-properties 1))
              (number (match-string-no-properties 2))
              (label (match-string-no-properties 3)))
          (when (and (search-forward (format "\\end{%s}" env) nil t)
                     (<= pos (point)))
            (tex-site-workbook--find label number)))))))

(defun tex-site-workbook-jump (item)
  "Visit the source of workbook ITEM, read with completion.
The default is the problem at point, else what the clipboard suggests.
\\[xref-go-back] returns."
  (interactive (list (tex-site-workbook-read-item
                      nil "Jump to: " (tex-site-workbook--problem-at-point))))
  (require 'xref)
  (xref-push-marker-stack)
  (find-file (tex-site-workbook--file (plist-get item :file)))
  (widen)
  (goto-char (point-min))
  (unless (search-forward (format "\\label{%s}" (plist-get item :label)) nil t)
    (user-error "%s is no longer in %s" (plist-get item :label)
                (plist-get item :file)))
  (beginning-of-line)
  (recenter 3))

;;;; Writing solutions

(defun tex-site-workbook--read-group ()
  "Read a TeX argument at point and return its text without braces.
Move point past it."
  (skip-chars-forward " \t\n")
  (cond ((eq (char-after) ?{)
         (let ((start (point)))
           (forward-sexp)
           (buffer-substring-no-properties (1+ start) (1- (point)))))
        ((looking-at "\\\\\\(?:[A-Za-z]+\\|.\\)\\|.")
         (goto-char (match-end 0))
         (match-string-no-properties 0))))

(defun tex-site-workbook--sheet-macros (file)
  "Return the \\newcommand macros of sheet FILE as (NAME NARGS BODY)."
  (let ((source (tex-site-workbook--file file)))
    (with-temp-buffer
      (insert-file-contents source)
      (when (search-forward "\\begin{document}" nil t)
        (narrow-to-region (point-min) (point)))
      (goto-char (point-min))
      (with-syntax-table tex-site-workbook--tex-syntax
        (let (macros)
          (while (re-search-forward
                  (concat "^\\\\\\(?:re\\|provide\\)?newcommand\\*?"
                          "{?\\\\\\([A-Za-z]+\\)}?\\(?:\\[\\([0-9]\\)\\]\\)?"
                          "\\(\\[\\)?")
                  nil t)
            ;; Macros with an optional argument are left alone.
            (unless (match-beginning 3)
              (let ((name (match-string-no-properties 1))
                    (nargs (string-to-number (or (match-string 2) "0"))))
                (push (list name nargs (tex-site-workbook--read-group)) macros))))
          macros)))))

(defun tex-site-workbook--expand-macros (text macros)
  "Expand MACROS, as from `tex-site-workbook--sheet-macros', in TEXT."
  (with-temp-buffer
    (insert text)
    (goto-char (point-min))
    (with-syntax-table tex-site-workbook--tex-syntax
      (let ((budget 1000))
        (while (and (> budget 0)
                    (re-search-forward "\\\\\\([A-Za-z]+\\)" nil t))
          (when-let* ((macro (assoc (match-string 1) macros)))
            (let ((start (match-beginning 0))
                  (body (nth 2 macro))
                  args)
              (dotimes (_ (nth 1 macro))
                (push (tex-site-workbook--read-group) args))
              (setq args (nreverse args))
              (setq body (replace-regexp-in-string
                          "#\\([1-9]\\)"
                          (lambda (m)
                            (or (nth (1- (string-to-number (substring m 1)))
                                     args)
                                ""))
                          body t t))
              ;; Keep a macro name from running into following letters.
              (when (and (string-match-p "\\\\[A-Za-z]+\\'" body)
                         (looking-at "[A-Za-z]"))
                (setq body (concat body " ")))
              (delete-region start (point))
              (goto-char start)
              (insert body)
              (goto-char start)
              (setq budget (1- budget)))))))
    (buffer-string)))

(defun tex-site-workbook-solution-insert (problem)
  "Insert the statement of PROBLEM and an empty solution block.
The sheet's own macros are expanded in the statement and its
references replaced by numbers, so that it typesets in any document."
  (interactive (list (tex-site-workbook-read-problem)))
  (let* ((file (plist-get problem :file))
         (tag (tex-site-workbook--tag problem))
         (statement (tex-site-workbook--resolve-refs
                     (tex-site-workbook--expand-macros (plist-get problem :statement)
                                                       (tex-site-workbook--sheet-macros file))
                     file)))
    (unless (bolp) (insert "\n"))
    (insert (format "\\begin{problem}[%s]\n%s\n\\end{problem}\n\n" tag statement)
            (format "\\begin{solution}[%s]\n" tag))
    (save-excursion (insert "\n\\end{solution}\n"))))

;;;; The grader

(defvar tex-site-workbook--graders (make-hash-table :test #'equal)
  "Map from a workbook directory to the agent-shell buffer of its grader.")

(defvar-local tex-site-workbook--grader-sent nil
  "In a grader, the problems, as (FILE . LABEL), already sent to it.")

(defun tex-site-workbook--instruction ()
  "Return the referee instruction from the workbook's config.json."
  (require 'json)
  (let-alist (json-read-file (tex-site-workbook--file "config.json"))
    .modules.exercises.feedback.instruction))

(defun tex-site-workbook--with-instructions (text)
  "Return TEXT followed by `tex-site-workbook-grader-instructions'."
  (if (member tex-site-workbook-grader-instructions '(nil ""))
      text
    (concat text "  " tex-site-workbook-grader-instructions)))

(defun tex-site-workbook-grader ()
  "Return the grader's agent shell, starting one in the workbook if needed.
Each workbook has its own grader.  See `tex-site-workbook-grader-config'
and `tex-site-workbook-grader-setup-hook'."
  (require 'agent-shell)
  (let ((directory (tex-site-workbook--current)))
    (unless (buffer-live-p (gethash directory tex-site-workbook--graders))
      (let ((config (copy-alist
                     (cond ((functionp tex-site-workbook-grader-config)
                            (funcall tex-site-workbook-grader-config))
                           (tex-site-workbook-grader-config)
                           (t (agent-shell-select-config
                               :prompt "Grader agent: "))))))
        (setf (alist-get :buffer-name config)
              (format "%s grader" (tex-site-workbook--title directory)))
        (let ((buffer (agent-shell--start :config config
                                          :no-focus t
                                          :new-session t
                                          :session-strategy 'new
                                          :cwd directory)))
          (puthash directory buffer tex-site-workbook--graders)
          (with-current-buffer buffer
            (setq tex-site-workbook-directory directory)
            (run-hooks 'tex-site-workbook-grader-setup-hook)))))
    (gethash directory tex-site-workbook--graders)))

(defun tex-site-workbook--solution-block ()
  "Return (PROBLEM . BODY) for the solution block around point, or nil."
  (save-excursion
    (let ((pos (point)))
      (end-of-line)
      (when (re-search-backward
             "\\\\begin{solution}\\[\\(?:\\([0-9.]+\\) +\\)?\\(pr:[^]]+\\)\\]"
             nil t)
        (let ((number (match-string-no-properties 1))
              (label (match-string-no-properties 2))
              (start (match-end 0)))
          (when (and (search-forward "\\end{solution}" nil t)
                     (<= pos (point)))
            (let ((body (string-trim (buffer-substring-no-properties
                                      start (match-beginning 0)))))
              (cons (tex-site-workbook--find label number) body))))))))

(defun tex-site-workbook-solution-send (&optional submit)
  "Put a solution into the grader's prompt and switch to it.
Inside a \\begin{solution}[NUMBER LABEL] block, use that block.
Otherwise use the region, asking which problem it solves.
The first message for a problem in a grader session asks for a
review; later ones give the revision.  The prompt is left unsent,
so that the model and mode can be chosen first; with prefix arg
SUBMIT, submit it at once and stay in the current buffer."
  (interactive "P")
  (pcase-let* ((`(,problem . ,body)
                (if (use-region-p)
                    (cons (tex-site-workbook-read-problem)
                          (string-trim (buffer-substring-no-properties
                                        (region-beginning) (region-end))))
                  (or (tex-site-workbook--solution-block)
                      (user-error "Not in a solution block and no region"))))
               (id (cons (plist-get problem :file) (plist-get problem :label)))
               (name (format "Problem %s (%s)"
                             (or (plist-get problem :number) "?")
                             (plist-get problem :label)))
               (buffer (if (string-empty-p body)
                           (user-error "The solution is empty")
                         (tex-site-workbook-grader)))
               (text
                (if (member id (buffer-local-value
                                'tex-site-workbook--grader-sent buffer))
                    (format "Revised solution to %s:\n\n%s" name body)
                  (format "Referee my solution to %s, in %s.  Read the \
problem there, with the definitions and earlier problems it depends on and \
anything it cites.  Don't reveal the sheet's hint or official solution unless \
I ask, and don't edit any files.  I may send revisions or questions later.

%s

My solution:

%s"
                          name (plist-get problem :file)
                          (tex-site-workbook--with-instructions
                           (tex-site-workbook--instruction))
                          body))))
    (agent-shell-insert :text text :submit submit :no-focus t
                        :shell-buffer buffer)
    (with-current-buffer buffer
      (cl-pushnew id tex-site-workbook--grader-sent :test #'equal))
    (deactivate-mark)
    (if submit
        (display-buffer buffer)
      (pop-to-buffer buffer))))

(defun tex-site-workbook-ask (item)
  "Start a question about workbook ITEM in the grader.
The default is the problem at point, else what the clipboard suggests.
An active region becomes the start of the question.  The prompt is
left unsent, with point at its end."
  (interactive (list (tex-site-workbook-read-item
                      nil "Ask about: " (tex-site-workbook--problem-at-point))))
  (let* ((question (when (use-region-p)
                     (string-trim (buffer-substring-no-properties
                                   (region-beginning) (region-end)))))
         (buffer (tex-site-workbook-grader))
         (text (format "%s\n\n%s"
                       (tex-site-workbook--with-instructions
                        (format "A question about %s, in %s.  Read it there, \
with what it depends on.  Don't edit files."
                                (tex-site-workbook--describe item)
                                (plist-get item :file)))
                       (or question ""))))
    (deactivate-mark)
    (agent-shell-insert :text text :no-focus t :shell-buffer buffer)
    (pop-to-buffer buffer)
    (goto-char (point-max))))

;;;; Minor mode for a file of solutions

(defvar-keymap tex-site-workbook-command-map
  :doc "Commands for working through the workbook from a TeX buffer.
Bind this map to a prefix key, for example in
`tex-site-workbook-solutions-mode-map'."
  "b" #'tex-site-workbook
  "j" #'tex-site-workbook-jump
  "a" #'tex-site-workbook-ask
  "s" #'tex-site-workbook-solution-send
  "i" #'tex-site-workbook-solution-insert)

(defvar-keymap tex-site-workbook-solutions-mode-map
  :doc "Keymap for `tex-site-workbook-solutions-mode'.
It is empty by default; bind `tex-site-workbook-command-map' to a prefix
here.")

;;;###autoload
(define-minor-mode tex-site-workbook-solutions-mode
  "Work through a workbook from a TeX buffer of solutions.
Solutions go in blocks \\begin{solution}[NUMBER LABEL] ...
\\end{solution}; `tex-site-workbook-solution-insert' starts one.
The workbook is the one containing the file, the one named by the
file-local variable `tex-site-workbook-directory', or the one chosen
the first time a command needs it.

The mode's keymap, `tex-site-workbook-solutions-mode-map', is empty
until you bind a prefix to `tex-site-workbook-command-map' there:

\\{tex-site-workbook-command-map}"
  :lighter " Workbook")

(provide 'tex-site-workbook)
;;; tex-site-workbook.el ends here
