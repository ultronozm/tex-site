;;; -*- lexical-binding: t; -*-
;;; Add permanent citations before exercises supplies fallback IDs.

(defun tex2html-stable-tags--annotate (_auxfile)
  "Add registry badges and preset IDs on exercises with live tags."
  (let* ((options (gethash "stable-tags" tex2html-active-modules))
         (exercises (gethash "exercises" tex2html-active-modules))
         (environments (and exercises (gethash "environments" exercises ["problem" "exercise"])))
         (case-fold-search nil)
         (stem (file-name-base tex2html-source-file))
         (sheet (if (string-match "\\`\\([0-9]\\{8\\}T[0-9]\\{6\\}\\)--" stem)
                    (match-string 1 stem) stem))
         (live (make-hash-table :test #'equal))
         (retired (make-hash-table :test #'equal))
         (json-encoding-pretty-print nil))
    (with-temp-buffer
      (insert-file-contents (gethash "registry" options "tags.tsv"))
      (dolist (line (split-string (buffer-string) "\n" t))
        (unless (string-prefix-p "#" line)
          (pcase-let ((`(,tag ,key ,label ,status . ,_) (mapcar #'string-trim (split-string line "\t"))))
            (when (equal sheet key)
              (puthash (or label "") tag (if (string-empty-p (or status "")) live retired)))))))
    (goto-char (point-min))
    (while (and (> (hash-table-count live) 0)
                (re-search-forward "<\\(h[1-6]\\|div\\)\\b[^>]*>" nil t))
      (let* ((element (match-string 1))
             (opening (match-string 0))
             (classes (split-string (or (tex2html-html-attribute "class" opening) "")))
             (id (tex2html-html-attribute "id" opening))
             (label (if (and (equal element "h1") (member "title" classes)) ""
                      (and id (xml-substitute-special id))))
             (tag (gethash label live)))
        (when tag
          (let ((badge (format (concat "<a class=\"stable-tag\" href=\"tag/%s.html\""
                                       " title=\"Stable tag: cite as Tag %s\">Tag %s</a>")
                               tag tag tag)))
            (remhash label live)
            (if (equal element "div")
                (progn
                  (when (and (seq-some (lambda (kind) (member kind classes)) environments)
                             (not (tex2html-html-attribute "data-progress-ids" opening)))
                    (let ((ids (if (gethash label retired) (vector tag)
                                 (vector tag (concat tex2html-source-file "#" label)))))
                      (backward-char)
                      (insert " data-progress-ids=\"" (xml-escape-string (json-encode ids)) "\"")
                      (forward-char)))
                  (insert badge))
              (search-forward (format "</%s>" element))
              (goto-char (match-beginning 0))
              (insert " " badge))))))
    (unless (zerop (hash-table-count live))
      (error "%s: no heading or statement for live tag(s) %s"
             tex2html-source-file (string-join (hash-table-values live) ", ")))))

;; Site hooks run first.  Within the module hooks, IDs must be available to
;; exercises regardless of manifest load order.
(add-hook 'tex2html-postprocess-html-functions #'tex2html-stable-tags--annotate -10)
