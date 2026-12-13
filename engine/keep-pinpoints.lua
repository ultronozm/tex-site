-- Keep \cite[...] pinpoints verbatim.  Citeproc reads a suffix such as
-- "(4.1)", "p. 5" or "Section 4.2" as a locator, and drops it for keys that
-- are not in a bibliography database (thebibliography entries).  For
-- citations with a prefix or suffix, emit citeproc's own placeholder markup
-- for unknown keys instead, which tex2html.el then links to the entries.
local function keep(el)
  local has_extra = false
  for _, c in ipairs(el.citations) do
    if #c.suffix > 0 or #c.prefix > 0 then has_extra = true end
  end
  if not has_extra then return nil end
  local out = pandoc.Inlines({pandoc.Str("(")})
  for i, c in ipairs(el.citations) do
    if i > 1 then out:extend({pandoc.Str(";"), pandoc.Space()}) end
    if #c.prefix > 0 then out:extend(c.prefix); out:insert(pandoc.Space()) end
    out:insert(pandoc.Strong({pandoc.Str(c.id .. "?")}))
    if #c.suffix > 0 then
      local first = c.suffix[1]
      if not (first.t == "Str" and first.text:match("^,")) then
        out:insert(pandoc.Str(","))
        if first.t ~= "Space" then out:insert(pandoc.Space()) end
      end
      out:extend(c.suffix)
    end
  end
  out:insert(pandoc.Str(")"))
  local ids = {}
  for _, c in ipairs(el.citations) do ids[#ids + 1] = c.id end
  return pandoc.Span(out, {class = "citation", ["data-cites"] = table.concat(ids, " ")})
end

-- Leave documents with a real bibliography (e.g. \bibliography{...}) to citeproc.
function Pandoc(doc)
  if doc.meta.bibliography or doc.meta.references then return nil end
  return doc:walk({Cite = keep})
end
