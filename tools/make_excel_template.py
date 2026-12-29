"""Build js/excel-template.json from the original workbook: layout, styles, formulas and the
chart only. The repo is public, so every result, date and guest name is removed.

Usage:  python tools/make_excel_template.py "Poker Don't Touch.xlsx"
"""
import html
import json
import re
import sys
import zipfile
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "js" / "excel-template.json"
CELL = re.compile(r'<c r="([A-Z]+)(\d+)"([^>]*?)(?:/>|>(.*?)</c>)', re.S)


def mute(parts, sheet, wanted):
    """Grey text (and a grey header) for the cells of players who no longer play."""
    styles = parts["xl/styles.xml"]
    grab = lambda tag: re.search(rf"<{tag} count=\"\d+\">(.*?)</{tag}>", styles, re.S)[1]
    split = lambda tag, xml: re.findall(rf"<{tag}(?:\s[^>]*)?/>|<{tag}(?:\s[^>]*)?>.*?</{tag}>", xml, re.S)
    fonts, fills, xfs = split("font", grab("fonts")), split("fill", grab("fills")), split("xf", grab("cellXfs"))
    made = {}

    def grey(style):
        if style not in made:
            xf = xfs[int(style)]
            font = fonts[int(re.search(r'fontId="(\d+)"', xf)[1])]
            font = re.sub(r"<color [^>]*/>", '<color rgb="FF999999"/>', font)
            if font not in fonts:
                fonts.append(font)
            xf = re.sub(r'fontId="\d+"', f'fontId="{fonts.index(font)}"', xf)
            if 'fillId="2"' in xf:  # the green header
                fill = fills[2].replace("FF339966", "FFE0E0E0")
                if fill not in fills:
                    fills.append(fill)
                xf = xf.replace('fillId="2"', f'fillId="{fills.index(fill)}"')
            xfs.append(xf)
            made[style] = str(len(xfs) - 1)
        return made[style]

    parts[sheet] = re.sub(r'<c r="([A-Z]+)(\d+)" s="(\d+)"', lambda m: m[0] if not wanted(m[1], int(m[2]))
                          else f'<c r="{m[1]}{m[2]}" s="{grey(m[3])}"', parts[sheet])
    for tag, items in (("fonts", fonts), ("fills", fills), ("cellXfs", xfs)):
        styles = re.sub(rf"<{tag} count=.*?</{tag}>", lambda _: f'<{tag} count="{len(items)}">{"".join(items)}</{tag}>', styles, flags=re.S)
    parts["xl/styles.xml"] = styles


def main(src):
    z = zipfile.ZipFile(src)
    parts = {n: z.read(n).decode("utf-8") for n in z.namelist()}
    strings = [html.unescape("".join(re.findall(r"<t[^>]*>(.*?)</t>", si, re.S)))
               for si in re.findall(r"<si>(.*?)</si>", parts.pop("xl/sharedStrings.xml"), re.S)]

    def clean(keep):
        def cell(m):
            col, row, attrs, body = m[1], int(m[2]), m[3], m[4] or ""
            style = re.search(r' s="\d+"', attrs)
            head = f'<c r="{col}{row}"{style[0] if style else ""}'
            value = re.search(r"<v>(.*?)</v>", body, re.S)
            if not keep(col, row) or "<f" in body or not value:
                return head + "/>"  # formulas and results are written by js/excel.js
            if ' t="s"' in attrs:
                text = html.escape(strings[int(value[1])], quote=False)
                return f'{head} t="inlineStr"><is><t>{text}</t></is></c>'
            return f"{head}><v>{value[1]}</v></c>"
        return cell

    poker, data = "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"
    parts[poker] = CELL.sub(clean(lambda c, r: r <= 36), parts[poker])
    parts[data] = CELL.sub(clean(lambda c, r: r == 1 or (r == 2 and len(c) == 1 and c <= "M")), parts[data])
    # זילו and ניר: history only
    mute(parts, poker, lambda c, r: (c == "H" and r <= 8) or (c == "G" and r >= 35))
    mute(parts, data, lambda c, r: c in ("G", "M", "V", "AB"))
    chart = "xl/charts/chart1.xml"
    line = re.search(r"<c:f>Poker!\$G\$35</c:f>.*?</c:ser>", parts[chart], re.S)[0]
    parts[chart] = parts[chart].replace(line, re.sub(r'srgbClr val="\w+"', 'srgbClr val="BFBFBF"', line))
    # texts are inline now; ask Excel to recalculate when the file is opened
    drop = "xl/_rels/workbook.xml.rels"
    parts[drop] = re.sub(r'<Relationship [^>]*sharedStrings[^>]*/>', "", parts[drop])
    types = "[Content_Types].xml"
    parts[types] = re.sub(r'<Override [^>]*sharedStrings[^>]*/>', "", parts[types])
    parts["xl/workbook.xml"] = parts["xl/workbook.xml"].replace("<calcPr/>", '<calcPr fullCalcOnLoad="1"/>')

    text = json.dumps(parts, ensure_ascii=False, separators=(",", ":"))
    leaks = [s for s in strings if re.fullmatch(r"\d\d\.\d\d\.\d\d", s) and s in text]
    leaks += [v for n in (poker, data) for v in re.findall(r"<v>(.*?)</v>", parts[n]) if v != "0.0"]
    if leaks:
        sys.exit(f"results left in the template: {leaks[:3]}")
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {OUT.name}: {len(parts)} parts, {len(text) // 1024} KB")


if __name__ == "__main__":
    main(sys.argv[1])
