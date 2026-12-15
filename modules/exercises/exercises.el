;;; exercises.el --- annotate exercises for progress tracking  -*- lexical-binding: t; -*-

(defun tex2html-exercises--review-patterns (options)
  "Return the compiled review label globs from OPTIONS."
  (mapcar #'wildcard-to-regexp (gethash "reviewLabels" options)))

(defun tex2html-exercises--review-p (label patterns)
  "Return non-nil if LABEL matches one of the compiled PATTERNS."
  (let ((case-fold-search nil))
    (seq-some (lambda (pattern) (string-match-p pattern label)) patterns)))

(defun tex2html-exercises--append-aliases (ids default-id rows)
  "Append aliases from ROWS matching DEFAULT-ID or an original ID in IDS."
  (let ((original (append ids nil)))
    (vconcat
     (delete-dups
      (append original
              (cl-loop for row in rows
                       for destination = (car row)
                       when (or (equal destination default-id) (member destination original))
                       append (copy-sequence (cdr row))))))))

(defun tex2html-exercises-annotate (_auxfile)
  "Attach progress IDs and mark review exercises on the current page."
  (let* ((options (gethash "exercises" tex2html-active-modules))
         (environments (gethash "environments" options '["problem" "exercise"]))
         (review-patterns (tex2html-exercises--review-patterns options))
         (aliases (when-let* (((gethash "aliases" options))
                              (file (getenv "TEX_SITE_EXERCISE_ALIASES")))
                    (with-temp-buffer
                      (insert-file-contents file)
                      (json-parse-buffer :array-type 'list))))
         (seen (make-hash-table :test 'equal))
         (json-encoding-pretty-print nil))
    (goto-char (point-min))
    (while (re-search-forward "<div\\b[^>]*>" nil t)
      (let* ((tag (match-string 0))
             (classes (split-string (or (tex2html-html-attribute "class" tag) "")))
             (kind (cl-find-if (lambda (class) (seq-contains-p environments class)) classes))
             (anchor (tex2html-html-attribute "id" tag))
             (preset (tex2html-html-attribute "data-progress-ids" tag)))
        (when kind
          (if (or (null anchor) (string-empty-p anchor))
              (message "Warning: an unlabeled %s in %s needs a LaTeX label for progress tracking"
                       kind tex2html-source-file)
            (let* ((label (xml-substitute-special anchor))
                   (default-id (concat tex2html-source-file "#" label))
                   (ids (if preset
                            (json-parse-string (xml-substitute-special preset))
                          (vector default-id)))
                   (expanded (if aliases (tex2html-exercises--append-aliases ids default-id aliases)
                               ids))
                   (changed (not (equal ids expanded)))
                   (encoded (when (or (not preset) changed)
                              (xml-escape-string (json-encode expanded))))
                   (review (tex2html-exercises--review-p label review-patterns)))
              (seq-doseq (id ids)
                (when (gethash id seen)
                  (error "Duplicate progress ID %s in %s" id tex2html-source-file))
                (puthash id t seen))
              (when (and changed preset)
                (save-excursion
                  (goto-char (- (point) (length tag)))
                  (when (re-search-forward (tex2html--html-attribute-regexp "data-progress-ids")
                                           (+ (point) (length tag)) t)
                    (replace-match (concat "\"" encoded "\"") t t nil 1))))
              (when (or (not preset) changed review)
                (backward-char)
                (unless preset
                  (insert " data-progress-ids=\"" encoded "\""))
                (when changed
                  (insert " data-progress-base-count=\"" (number-to-string (length ids)) "\""))
                (when review
                  (insert " data-progress-review=\"\""))
                (forward-char)))))))))

(add-hook 'tex2html-postprocess-html-functions #'tex2html-exercises-annotate)

(defun tex2html-exercises--mark-exclusions (_auxfile)
  "Set page-level switches for features that exclude the current sheet."
  (let ((options (gethash "exercises" tex2html-active-modules))
        (case-fold-search nil))
    (dolist (feature '(("hints" . "hints") ("readingCards" . "reading-cards")))
      (let ((setting (gethash (car feature) options)))
        (when (and (hash-table-p setting)
                   (seq-some (lambda (pattern)
                               (string-match-p (wildcard-to-regexp pattern) tex2html-source-file))
                             (gethash "exclude" setting)))
          (tex2html-insert-head "<meta name=\"tex-site:exercises-no-" (cdr feature) "\">\n"))))))

(add-hook 'tex2html-postprocess-html-functions #'tex2html-exercises--mark-exclusions)

(defun tex2html-exercises--sheet (page)
  "Return (PROGRESS . DESTINATIONS) for an opted-in local PAGE."
  (when (and (string-match-p "\\`[^/]+\\.html\\'" page)
             (file-readable-p page))
    (with-temp-buffer
      (insert-file-contents page)
      (let* ((case-fold-search nil)
             (options (gethash "exercises" tex2html-active-modules))
             (patterns (gethash "documents" options))
             progress destinations)
        (goto-char (point-min))
        (when (and (re-search-forward "<meta name=\"tex-site:source\" content=\"\\([^\"]+\\)\"" nil t)
                   (let ((source (xml-substitute-special (match-string 1))))
                     (seq-some (lambda (pattern)
                                 (string-match-p (wildcard-to-regexp pattern) source))
                               patterns)))
          (while (re-search-forward "<div\\b[^>]*>" nil t)
            (let* ((tag (match-string 0))
                   (id (tex2html-html-attribute "id" tag))
                   (ids (tex2html-html-attribute "data-progress-ids" tag)))
              (when (and id ids
                         (looking-at (concat "[[:space:]]*"
                                             "\\(?:<a\\b[^>]*>[^<]*</a>[[:space:]]*\\)?"
                                             "<p>[[:space:]]*<strong>\\([^<]+\\)</strong>")))
                (let ((heading (match-string 1)))
                  (push (json-parse-string (xml-substitute-special ids)) progress)
                  (push (vector (xml-substitute-special id)
                                (xml-substitute-special heading))
                        destinations))))))
        (when progress
          (cons (vconcat (nreverse progress)) (vconcat (nreverse destinations))))))))

(defun tex2html-exercises--listing-entry (entry)
  "Add progress and problem destinations to the index listing ENTRY."
  (if-let* (((equal (alist-get 'type entry) "tex"))
            ;; The generated table uses listing fields to annotate its links.
            ((or (not (tex2html-exercises--chapter-links-p))
                 (file-readable-p "index.org")))
            (sheet (tex2html-exercises--sheet (concat (alist-get 'file entry) ".html"))))
      (append entry `((sheetProgress . ,(car sheet)) (sheetProblems . ,(cdr sheet))))
    entry))

(defun tex2html-exercises--chapter-links-p ()
  "Return non-nil if the index should annotate chapter links only."
  (equal (gethash "indexLinks" (gethash "exercises" tex2html-active-modules))
         "chapters"))

(defun tex2html-exercises--chapter-pages ()
  "Return the local HTML filenames eligible for chapter link counts."
  (if-let* ((pages (getenv "TEX_SITE_EXERCISE_CHAPTER_PAGES")))
      (json-parse-string pages :array-type 'list)
    (mapcar (lambda (source)
              (concat (file-name-sans-extension source) ".html"))
            (tex2html-buildable-tex-files))))

(defun tex2html-exercises--index-link-attributes (page sheets)
  "Insert PAGE's progress attributes before the last character of the link tag.
Cache the progress data read from note pages in SHEETS."
  (let ((sheet (gethash page sheets 'unread)))
    (when (eq sheet 'unread)
      (setq sheet (unless (string-match-p "[:\\\\]" page)
                    (tex2html-exercises--sheet page)))
      (puthash page sheet sheets))
    (when sheet
      (backward-char)
      (insert " data-sheet-progress=\"" (xml-escape-string (json-encode (car sheet)))
              "\" data-sheet-problems=\"" (xml-escape-string (json-encode (cdr sheet))) "\"")
      (forward-char))))

(defun tex2html-exercises--index-review (linked-sheets listing)
  "Publish review labels and their progress IDs for the index.
Use LISTING entries for the paginated index and include LINKED-SHEETS."
  (when-let* ((options (gethash "exercises" tex2html-active-modules))
              (patterns (tex2html-exercises--review-patterns options)))
    (let ((sheets (delq nil (hash-table-values linked-sheets)))
          reviews)
      (seq-doseq (entry listing)
        (when-let* ((progress (gethash "sheetProgress" entry)))
          (push (cons progress (gethash "sheetProblems" entry)) sheets)))
      (dolist (sheet sheets)
        (cl-loop for ids across (car sheet)
                 for problem across (cdr sheet)
                 for label = (aref problem 0)
                 when (tex2html-exercises--review-p label patterns)
                 do (push (vector label ids) reviews)))
      (when reviews
        (tex2html-insert-head
         "<meta name=\"tex-site:review-problems\" content=\""
         (xml-escape-string (json-encode (vconcat (delete-dups (nreverse reviews)))))
         "\">\n")))))

(defun tex2html-exercises-index-annotate ()
  "Add progress data to eligible index links to opted-in built sheets."
  (let* ((chapters-only (tex2html-exercises--chapter-links-p))
         (chapter-pages (when chapters-only (tex2html-exercises--chapter-pages)))
         (sheets (make-hash-table :test 'equal))
         (json-encoding-pretty-print nil)
         ;; A separate first-link flag for each open list item handles nested lists.
         items
         (tags (if chapters-only
                   "<!--\\(?:.\\|\n\\)*?-->\\|</?li\\b[^>]*>\\|<a\\b[^>]*>"
                 "<a\\b[^>]*>")))
    (goto-char (point-min))
    (while (re-search-forward tags nil t)
      (let ((tag (match-string 0)))
        (cond
         ((string-prefix-p "<li" tag t) (push nil items))
         ((string-prefix-p "</li" tag t) (pop items))
         ((string-prefix-p "<a" tag t)
          (when-let* ((href (tex2html-html-attribute "href" tag))
                      (href (xml-substitute-special href)))
            (let* ((first-link (and items (not (car items))))
                   (path (car (split-string href "[?#]")))
                   (page (string-remove-prefix "./"
                                               (decode-coding-string (url-unhex-string path) 'utf-8))))
              (when items (setcar items t))
              (when (and (not (tex2html-html-attribute "data-sheet-progress" tag))
                         (or (not chapters-only)
                             (and first-link (equal path href) (member page chapter-pages))
                             (member "tex-site-exercises-index-link"
                                     (split-string (or (tex2html-html-attribute "class" tag) "")))))
                (tex2html-exercises--index-link-attributes page sheets))))))))
    (goto-char (point-min))
    (let* ((all (and (not tex2html-source-file)
                     (re-search-forward (tex2html--html-attribute-regexp "data-exercises-continue") nil t)
                     (equal (or (match-string 2) (match-string 3)) "all")))
           (listing (when (and (not tex2html-source-file)
                               (or all (gethash "reviewLabels" (gethash "exercises" tex2html-active-modules))))
                      (with-temp-buffer
                        (insert-file-contents "listing.json")
                        (json-parse-buffer)))))
      (when all
        ;; A landing page can omit every sheet link.  Its progress panel
        ;; still needs the entire collection for exports and orphan checks.
        (tex2html-insert-head
         "<script type=\"application/json\" id=\"tex-site-exercise-sheets\">"
         (tex2html--script-json
          (vconcat (cl-loop for entry across listing
                            for ids = (gethash "sheetProgress" entry)
                            when ids collect (vector (gethash "file" entry) (gethash "title" entry)
                                                     ids (gethash "sheetProblems" entry)))))
         "</script>\n"))
      (tex2html-exercises--index-review sheets listing))))

(when (and tex2html-active-modules (not tex2html-source-file))
  (add-hook 'tex2html-index-listing-entry-functions #'tex2html-exercises--listing-entry)
  (add-hook 'tex2html-index-postprocess-html-functions #'tex2html-exercises-index-annotate))
