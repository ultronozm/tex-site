;;; -*- lexical-binding: t; -*-

(defun tex2html-reference-previews--chapter (auxfile)
  "Publish the number of the chapter labeled chap in AUXFILE."
  (when-let* ((number (gethash "chap" (tex2html-label-number-hash-table auxfile)))
              ((not (string-empty-p number))))
    (tex2html-insert-head "<meta name=\"tex-site:chapter\" content=\""
                          (xml-escape-string number) "\">\n")))

(add-hook 'tex2html-postprocess-html-functions #'tex2html-reference-previews--chapter)
