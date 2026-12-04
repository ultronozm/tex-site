"""Attach a source link to one numbered statement in the built fixture."""

from html import escape
import json
from pathlib import Path


page = Path("exercises.html")
source = page.read_text(encoding="utf-8")
label = 'id="prob:squares"'
data = {"label": "Source", "links": [{"text": "square_odd", "href": "a.html#thm:successors"}]}
if "data-item-links=" not in source:
    page.write_text(source.replace(label, f'{label} data-item-links="{escape(json.dumps(data))}"', 1),
                    encoding="utf-8")
