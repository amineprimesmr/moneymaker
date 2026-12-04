#!/usr/bin/env python3
"""Reconstruit dashboard/public/i18n-<langue>.js à partir de dashboard/tools/i18n-<langue>.json (français → langue)."""
import json, pathlib
here = pathlib.Path(__file__).parent
for src in sorted(here.glob("i18n-*.json")):
    lang = src.stem[5:]
    d = json.loads(src.read_text())
    body = json.dumps(dict(sorted(d.items())), ensure_ascii=False, separators=(",", ":"))
    (here.parent / "public" / f"i18n-{lang}.js").write_text("MM_I18N_START(" + body + ");\n")
    print(lang, len(d), "textes")
