;;; exercises.el --- annotate exercises for progress tracking  -*- lexical-binding: t; -*-

(defun tex2html-exercises-annotate (_auxfile)
  "Attach progress IDs to labeled exercise environments on the current page."
  (let* ((options (gethash "exercises" tex2html-active-modules))
         (environments (gethash "environments" options '["problem" "exercise"]))
         (seen (make-hash-table :test 'equal))
         (json-encoding-pretty-print nil))
    (goto-char (point-min))
    (while (re-search-forward "<div\\b[^>]*>" nil t)
      (let* ((tag (match-string 0))
             (classes (split-string (or (tex2html--html-attribute "class" tag) "")))
             (kind (cl-find-if (lambda (class) (seq-contains-p environments class)) classes))
             (anchor (tex2html--html-attribute "id" tag))
             (preset (tex2html--html-attribute "data-progress-ids" tag)))
        (when kind
          (if (or (null anchor) (string-empty-p anchor))
              (message "Warning: an unlabeled %s in %s needs a LaTeX label for progress tracking"
                       kind tex2html-source-file)
            (let ((ids (if preset
                           (json-parse-string (xml-substitute-special preset))
                         (vector (concat tex2html-source-file "#"
                                         (xml-substitute-special anchor))))))
              (seq-doseq (id ids)
                (when (gethash id seen)
                  (error "Duplicate progress ID %s in %s" id tex2html-source-file))
                (puthash id t seen))
              (unless preset
                (backward-char)
                (insert " data-progress-ids=\"" (xml-escape-string (json-encode ids)) "\"")
                (forward-char)))))))))

(add-hook 'tex2html-postprocess-html-functions #'tex2html-exercises-annotate)
