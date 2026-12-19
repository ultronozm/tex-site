;;; -*- lexical-binding: t; -*-

(defun tex2html-chapters--area-number ()
  "Read the current note's area label from the standalone chapter table."
  (let ((file (gethash "output" (gethash "chapters" tex2html-active-modules) "chapters.tex"))
        (stem (file-name-sans-extension tex2html-source-file))
        (case-fold-search nil))
    (when (file-readable-p file)
      (with-temp-buffer
        (insert-file-contents file)
        (goto-char (point-min))
        ;; The comment gives the original stem even for TeX-escaped keys.
        (when (re-search-forward
               (concat "^\\\\chapters@set{.*}{\\([A-Z]+ [A-Za-z]*[0-9]+\\)}% "
                       (regexp-quote stem) "$") nil t)
          (match-string 1))))))

(defun tex2html-chapters--title (_auxfile)
  "Include the area label in the page title and chapter metadata."
  (when-let* ((number (tex2html-chapters--area-number)))
    (goto-char (point-min))
    (unless (search-forward "<meta name=\"tex-site:chapter\"" nil t)
      (tex2html-insert-head "<meta name=\"tex-site:chapter\" content=\"" number "\">\n"))
    (dolist (tag '("<title>" "<h1 class=\"title\">"))
      (goto-char (point-min))
      (when (and (search-forward tag nil t)
                 (not (looking-at (concat "\\(?:Chapter \\)?" (regexp-quote number) "\\b"))))
        (insert number ". ")))))

(add-hook 'tex2html-postprocess-html-functions #'tex2html-chapters--title 10)
