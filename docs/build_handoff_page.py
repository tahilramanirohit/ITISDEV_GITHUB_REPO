"""Turns docs/PANEL_HANDOFF_2026-12-25.md into the web page served at /handoff."""
import html, re
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = (root / "docs/PANEL_HANDOFF_2026-12-25.md").read_text()
out = root / "Pickleball Performance Dashboard/public/handoff/index.html"
STATUS = {"Built": "ok", "Built, not proven": "wait"}


def inline(text):
    text = html.escape(text, quote=False)
    text = re.sub(r"`([^`]+)`", r"<code>\1</code>", text)
    return re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)


def cells(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def table(lines):
    head, rows = cells(lines[0]), [cells(l) for l in lines[2:]]
    body = ""
    for row in rows:
        tds = ""
        for name, cell in zip(head, row):
            value = f'<span class="status {STATUS[cell]}">{cell}</span>' if cell in STATUS else inline(cell)
            tds += f'<td data-label="{html.escape(name)}">{value}</td>'
        body += f"<tr>{tds}</tr>"
    return f'<table class="c{len(head)}"><thead><tr>{"".join(f"<th scope=col>{inline(h)}</th>" for h in head)}</tr></thead><tbody>{body}</tbody></table>'


parts, nav = [], []
for block in re.split(r"\n\s*\n", src.strip()):
    lines = block.split("\n")
    heading = re.match(r"(#+) (.*)", lines[0])
    if heading:
        level, text = len(heading[1]), heading[2]
        slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
        if level == 2:
            nav.append(f'<a href="#{slug}">{html.escape(text)}</a>')
        parts.append(f'<h{level} id="{slug}">{inline(text)}</h{level}>')
        lines = lines[1:]
    if not lines:
        continue
    if lines[0].startswith("|"):
        parts.append(table(lines))
    elif lines[0].startswith("- "):
        parts.append("<ul>" + "".join(f"<li>{inline(l[2:])}</li>" for l in lines) + "</ul>")
    elif re.match(r"\d+\. ", lines[0]):
        parts.append("<ol>" + "".join(f"<li>{inline(l.split('. ', 1)[1])}</li>" for l in lines) + "</ol>")
    else:
        parts.append(f"<p>{inline(' '.join(lines))}</p>")

first_h2 = next(i for i, p in enumerate(parts) if p.startswith("<h2"))
parts.insert(first_h2, f'<nav aria-label="On this page">{"".join(nav)}</nav>')

CSS = """
:root{--bg:#f4f6f1;--surface:#fff;--ink:#142019;--ink2:#36423a;--line:#dce3da;--accent:#1f6b35;--ok:#dff0e3;--ok-ink:#17552a;--wait:#fff0c2;--wait-ink:#5c4300;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#141f19;--surface:#1c2a22;--ink:#f2f5f1;--ink2:#c6d3ca;--line:#33443a;--accent:#8fdca4;--ok:#1f4a2d;--ok-ink:#c9f2d4;--wait:#4d3c0c;--wait-ink:#ffe08a;color-scheme:dark}}
*{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:60rem;margin:0 auto;padding:calc(1.5rem + env(safe-area-inset-top)) max(1.25rem,env(safe-area-inset-right)) calc(4rem + env(safe-area-inset-bottom)) max(1.25rem,env(safe-area-inset-left))}
.back{display:inline-flex;align-items:center;min-height:44px;color:var(--accent);font-weight:600}
h1{font-size:clamp(1.75rem,6vw,2.5rem);line-height:1.15;letter-spacing:-.02em;margin:.5rem 0 1rem;text-wrap:balance}
h2{font-size:1.5rem;line-height:1.25;letter-spacing:-.01em;margin:3rem 0 .75rem;scroll-margin-top:1rem}h3{font-size:1.125rem;margin:1.75rem 0 .5rem}
p,li{max-width:44rem}p,ul,ol{margin:0 0 1rem}ul,ol{padding-left:1.4rem}li{margin:.4rem 0}
code{font:.875em ui-monospace,Menlo,monospace;background:var(--surface);border:1px solid var(--line);border-radius:5px;padding:.05em .3em}
nav{display:flex;flex-wrap:wrap;gap:0 1.25rem;border-block:1px solid var(--line);padding:.25rem 0;margin:1.5rem 0}
nav a{display:inline-flex;align-items:center;min-height:44px;color:var(--accent);font-weight:600}
a:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:4px}
table{width:100%;border-collapse:collapse;margin:1.25rem 0;font-size:.9375rem;line-height:1.5}
th,td{text-align:left;vertical-align:top;padding:.75rem 1rem .75rem 0;border-bottom:1px solid var(--line)}th{color:var(--ink2);font-size:.875rem}
td:first-child{font-weight:600}.c3 th:first-child{width:34%}
.status{display:inline-block;white-space:nowrap;border-radius:6px;padding:.1rem .5rem;font-weight:600;font-size:.875rem}.ok{background:var(--ok);color:var(--ok-ink)}.wait{background:var(--wait);color:var(--wait-ink)}
@media (max-width:640px){thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}table,tbody,tr,td{display:block}tr{padding:.9rem 0;border-bottom:1px solid var(--line)}td{border:0;padding:.15rem 0}
td:not(:first-child):not(:has(.status))::before{content:attr(data-label);display:block;font-size:.8125rem;color:var(--ink2);margin-top:.25rem}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
@media print{nav,.back{display:none}body{background:#fff}tr{break-inside:avoid}}
"""
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><title>PicklePro handoff: panel revisions</title><link rel="icon" href="/favicon.png"><style>{CSS}</style></head>
<body><main><a class="back" href="/">Back to PicklePro</a>
{chr(10).join(parts)}
</main></body></html>
""")
print("wrote", out.relative_to(root))
