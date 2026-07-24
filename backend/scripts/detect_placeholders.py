import sys
import json
import os
import re
import itertools
from xml.etree import ElementTree as ET

PLACEHOLDER_RE = re.compile(r"\{\{.*?\}\}", re.DOTALL)


def _clean_content(match_text):
    """Strips the {{ }} wrapper and collapses whitespace for display. A
    placeholder split across a hard-Enter paragraph break (see the
    frame-level join in _extract_from_text_frame) can contain an embedded
    '\\n' at the exact point it was split - collapse all whitespace runs to
    a single space so the dashboard shows one clean sentence instead of a
    visible line break in the middle of it. The raw `match_text` (with
    braces) is NOT stored anywhere else - identity is by walk-order ID now,
    not by text, so nothing downstream needs the exact original form."""
    return re.sub(r'\s+', ' ', match_text.strip('{}')).strip()


def extract_svg_placeholders(svg_content, id_counter):
    """Extract {{placeholder}} patterns from SVG text elements.

    Each match gets a sequential 'ph_N' id from `id_counter` (an
    itertools.count() shared with the caller) instead of being keyed by its
    own text - two elements with identical placeholder text no longer
    collide/overwrite each other (see main() note on why this changed).
    """
    placeholders_map = {}

    try:
        root = ET.fromstring(svg_content)
        viewBox = root.get('viewBox', '')
        width_attr = root.get('width', '1000')
        height_attr = root.get('height', '1000')

        svg_width = float(re.sub(r'[^\d.]', '', str(width_attr)) or 1000)
        svg_height = float(re.sub(r'[^\d.]', '', str(height_attr)) or 1000)

        if viewBox:
            parts = viewBox.strip().split()
            if len(parts) == 4:
                svg_width = float(parts[2])
                svg_height = float(parts[3])

        all_text_elements = root.iter()

        for elem in all_text_elements:
            tag = elem.tag.split('}')[-1] if '}' in elem.tag else elem.tag
            if tag not in ('text', 'tspan', 'flowRoot', 'flowPara'):
                continue

            full_text = (elem.text or '')
            for child in elem.iter():
                if child is not elem:
                    full_text += (child.text or '') + (child.tail or '')

            matches = PLACEHOLDER_RE.findall(full_text)
            if not matches:
                continue

            x = float(elem.get('x', 0) or 0)
            y = float(elem.get('y', 0) or 0)

            transform = elem.get('transform', '')
            tx, ty = 0.0, 0.0
            t_match = re.search(r'translate\(([-\d.]+)[,\s]+([-\d.]+)\)', transform)
            if t_match:
                tx = float(t_match.group(1))
                ty = float(t_match.group(2))

            x += tx
            y += ty

            font_size = float(re.sub(r'[^\d.]', '', elem.get('font-size', '18')) or 18)
            font_color = elem.get('fill', '#1e293b')
            font_weight = elem.get('font-weight', 'normal')
            font_style = elem.get('font-style', 'normal')
            text_anchor = elem.get('text-anchor', 'start')

            align_map = {'middle': 'CENTER', 'end': 'RIGHT', 'start': 'LEFT'}
            align_val = align_map.get(text_anchor, 'LEFT')

            estimated_width = max(len(full_text) * font_size * 0.6, font_size * 5)

            left_pct = (x / svg_width) * 100
            top_pct = (y / svg_height) * 100
            width_pct = min((estimated_width / svg_width) * 100, 50)
            height_pct = (font_size * 1.5 / svg_height) * 100

            for match in matches:
                ph_id = f"ph_{next(id_counter)}"
                placeholders_map[ph_id] = {
                    "content": _clean_content(match),
                    "left": round(left_pct, 2),
                    "top": round(top_pct, 2),
                    "width": round(width_pct, 2),
                    "height": round(height_pct, 2),
                    "fontSize": font_size,
                    "align": align_val,
                    "color": font_color if font_color.startswith('#') else '#1e293b',
                    "isBold": font_weight in ('bold', '700', '800', '900'),
                    "isItalic": font_style == 'italic'
                }

    except ET.ParseError as e:
        raise ValueError(f"Invalid SVG file: {e}")

    return placeholders_map, svg_width, svg_height


def extract_placeholders(shape, slide_width, slide_height, placeholders_map, id_counter,
                          scale_x=1.0, scale_y=1.0, offset_x=0.0, offset_y=0.0):
    if hasattr(shape, "shapes"):
        group_left_slide = (shape.left or 0) * scale_x + offset_x
        group_top_slide = (shape.top or 0) * scale_y + offset_y

        chOff_x, chOff_y = 0, 0
        chExt_cx, chExt_cy = 1, 1
        try:
            chOff = shape._element.xpath("./p:grpSpPr/a:xfrm/a:chOff")
            if chOff:
                chOff_x = int(chOff[0].get("x"))
                chOff_y = int(chOff[0].get("y"))
            else:
                chOff_x = shape.left or 0
                chOff_y = shape.top or 0

            chExt = shape._element.xpath("./p:grpSpPr/a:xfrm/a:chExt")
            if chExt:
                chExt_cx = int(chExt[0].get("cx"))
                chExt_cy = int(chExt[0].get("cy"))
            else:
                chExt_cx = shape.width or 1
                chExt_cy = shape.height or 1
        except Exception:
            chOff_x = shape.left or 0
            chOff_y = shape.top or 0
            chExt_cx = shape.width or 1
            chExt_cy = shape.height or 1

        new_scale_x = ((shape.width or 1) / (chExt_cx or 1)) * scale_x
        new_scale_y = ((shape.height or 1) / (chExt_cy or 1)) * scale_y
        new_offset_x = group_left_slide - chOff_x * new_scale_x
        new_offset_y = group_top_slide - chOff_y * new_scale_y

        for s in shape.shapes:
            extract_placeholders(s, slide_width, slide_height, placeholders_map, id_counter,
                                  new_scale_x, new_scale_y, new_offset_x, new_offset_y)

    if hasattr(shape, "table"):
        _extract_from_table(shape, slide_width, slide_height, placeholders_map, id_counter,
                             scale_x, scale_y, offset_x, offset_y)

    if hasattr(shape, "text_frame") and not hasattr(shape, "table"):
        _extract_from_text_frame(
            shape.text_frame,
            (shape.left or 0) * scale_x + offset_x,
            (shape.top or 0) * scale_y + offset_y,
            (shape.width or 0) * scale_x,
            (shape.height or 0) * scale_y,
            slide_width, slide_height, placeholders_map, id_counter,
        )


def _extract_from_table(shape, slide_width, slide_height, placeholders_map, id_counter,
                         scale_x, scale_y, offset_x, offset_y):
    """
    Walks a table cell-by-cell, computing each cell's OWN bounding box from
    cumulative column widths / row heights (not the whole table's box).
    Also respects merged cells (gridSpan/rowSpan) so a merge-origin cell's
    box spans the full merged area, and spanned (covered) cells are skipped
    entirely so they don't produce a duplicate/overlapping placeholder box.

    IMPORTANT: generate_preview.py's table-replacement loop must skip
    spanned cells with this EXACT same `is_spanned` check, in this exact
    row/column order, or its walk-order will drift out of sync with the IDs
    assigned here and replacements will land on the wrong placeholder.
    """
    table = shape.table

    col_widths = [col.width or 0 for col in table.columns]
    row_heights = [row.height or 0 for row in table.rows]

    col_offsets = []
    running = 0
    for w in col_widths:
        col_offsets.append(running)
        running += w

    row_offsets = []
    running = 0
    for h in row_heights:
        row_offsets.append(running)
        running += h

    table_left = (shape.left or 0) * scale_x + offset_x
    table_top = (shape.top or 0) * scale_y + offset_y

    for r_idx, row in enumerate(table.rows):
        for c_idx, cell in enumerate(row.cells):
            # Skip cells that are covered by a merge (not the merge origin) -
            # otherwise every covered cell duplicates the origin's placeholder.
            if getattr(cell, "is_spanned", False):
                continue
            if not hasattr(cell, "text_frame"):
                continue

            span_w = getattr(cell, "span_width", 1) or 1
            span_h = getattr(cell, "span_height", 1) or 1

            cell_left = table_left + col_offsets[c_idx] * scale_x
            cell_top = table_top + row_offsets[r_idx] * scale_y
            cell_width = sum(col_widths[c_idx:c_idx + span_w]) * scale_x
            cell_height = sum(row_heights[r_idx:r_idx + span_h]) * scale_y

            _extract_from_text_frame(
                cell.text_frame,
                cell_left, cell_top, cell_width, cell_height,
                slide_width, slide_height, placeholders_map, id_counter,
            )


def _extract_from_text_frame(text_frame, left_val, top_val, width_val, height_val,
                              slide_width, slide_height, placeholders_map, id_counter):
    paragraphs = list(text_frame.paragraphs)
    if not paragraphs:
        return

    # Join ALL paragraphs in this text frame into one block before matching,
    # instead of scanning paragraph-by-paragraph. This matters because a
    # hard Enter (creating a new <a:p>) splits a placeholder across two
    # SEPARATE paragraphs - unlike a run split, paragraph.text alone can't
    # merge that back together, so a paragraph-by-paragraph scan sees two
    # incomplete halves ("{{Lorem ipsum ... consecte-" and "tur ... sed}}")
    # and finds neither. PLACEHOLDER_RE is compiled with re.DOTALL, so the
    # inserted '\n' between paragraphs doesn't block a {{...}} that legally
    # spans one. Positioning isn't affected: every paragraph in this frame
    # already reuses the SAME shape-level box (left_val/top_val/width_val/
    # height_val) passed in below, so nothing is lost by treating them as
    # one combined block for matching purposes.
    full_text = "\n".join(p.text for p in paragraphs)
    matches = PLACEHOLDER_RE.findall(full_text)
    if not matches:
        return

    left_pct   = (left_val   / slide_width)  * 100
    top_pct    = (top_val    / slide_height) * 100
    width_pct  = (width_val  / slide_width)  * 100 if width_val else 10
    height_pct = (height_val / slide_height) * 100 if height_val else 10

    font_size_pt   = None
    font_color_hex = None
    is_bold        = False
    is_italic      = False

    # Gather font info across ALL paragraphs' runs in the frame (not just
    # one), since a placeholder may now span more than one of them.
    for paragraph in paragraphs:
        for run in paragraph.runs:
            if run.font:
                if not font_size_pt and run.font.size:
                    font_size_pt = run.font.size.pt
                if not font_color_hex and hasattr(run.font, "color"):
                    try:
                        if hasattr(run.font.color, "rgb") and run.font.color.rgb:
                            font_color_hex = f"#{str(run.font.color.rgb)}"
                    except Exception:
                        pass
                if run.font.bold:
                    is_bold = True
                if run.font.italic:
                    is_italic = True

    first_paragraph = paragraphs[0]
    if not font_size_pt and first_paragraph.font and first_paragraph.font.size:
        font_size_pt = first_paragraph.font.size.pt
    if not font_size_pt:
        font_size_pt = 18
    if not font_color_hex:
        font_color_hex = "#1e293b"

    align_val = "CENTER"
    raw_align = first_paragraph.alignment
    if raw_align is None:
        try:
            pPr = first_paragraph._p.find('{http://schemas.openxmlformats.org/drawingml/2006/main}pPr')
            if pPr is not None:
                algn = pPr.get('algn')
                if algn == 'r':
                    align_val = "RIGHT"
                elif algn == 'l':
                    align_val = "LEFT"
                else:
                    align_val = "CENTER"
        except Exception:
            align_val = "CENTER"
    else:
        align_str = str(raw_align)
        if "CENTER" in align_str:
            align_val = "CENTER"
        elif "RIGHT" in align_str:
            align_val = "RIGHT"
        else:
            align_val = "LEFT"

    # NOTE: previously this deduplicated by `if match not in
    # placeholders_map`, keyed by the placeholder's own text. That
    # silently MERGED any two placeholders that happened to contain
    # identical text anywhere in the deck - the second one's position
    # was lost entirely. Every match now gets its own sequential
    # 'ph_N' id (by walk order) regardless of its text, so duplicate
    # content across different placeholders is no longer a collision.
    for match in matches:
        ph_id = f"ph_{next(id_counter)}"
        placeholders_map[ph_id] = {
            "content":  _clean_content(match),
            "left":     left_pct,
            "top":      top_pct,
            "width":    width_pct,
            "height":   height_pct,
            "fontSize": font_size_pt,
            "align":    align_val,
            "color":    font_color_hex,
            "isBold":   is_bold,
            "isItalic": is_italic,
        }

def main():
    try:
        # Invoked by backend/src/routes/templates.js as:
        #   execFile(PYTHON_BIN, [scriptPath, localPath])
        # The backend downloads the file from Drive first (driveFiles.js).
        #
        # ID SCHEME: every placeholder's map key is now "ph_N" assigned by
        # WALK ORDER (slide -> shape recursion -> paragraph -> match, in
        # that exact sequence), not by the placeholder's own text. This is
        # deliberate and load-bearing:
        #   - It fixes a real bug where two placeholders with identical
        #     text used to silently collide into one map entry.
        #   - generate_preview.py re-walks the SAME original file in the
        #     SAME order and independently arrives at the same "ph_N" for
        #     the same occurrence - so replacements can be matched up by
        #     ID with no need to pass placeholder text back and forth.
        #   - The real placeholder text is still returned, under the
        #     "content" field of each mapping entry, purely for display
        #     (e.g. the reviewer dashboard). It is NOT used for identity
        #     anywhere downstream anymore.
        #   - HARD REQUIREMENT: this only holds if generate_preview.py is
        #     later run against the exact same, unmodified original file
        #     (same shape count/order, same paragraphs). If the file is
        #     re-saved/re-exported in between, the walk order - and so the
        #     ID <-> position mapping - can drift.
        if len(sys.argv) < 2:
            raise ValueError("Usage: detect_placeholders.py <local_file_path>")

        local_path = sys.argv[1]

        if not os.path.exists(local_path):
            raise ValueError(f"File not found: {local_path}")

        with open(local_path, "rb") as f:
            head = f.read(500)

        is_svg = local_path.lower().endswith(".svg") or b"<svg" in head
        id_counter = itertools.count()

        if is_svg:
            sys.stderr.write("Detected SVG file - using SVG parser\n")
            with open(local_path, "r", encoding="utf-8", errors="replace") as f:
                svg_text = f.read()
            placeholders_map, svg_width, svg_height = extract_svg_placeholders(svg_text, id_counter)

            print(json.dumps({
                "success": True,
                "file_type": "svg",
                "placeholders": list(placeholders_map.keys()),
                "placeholder_mappings": placeholders_map,
                "slide_width": svg_width,
                "slide_height": svg_height
            }))

        else:
            file_size = os.path.getsize(local_path)
            if file_size < 100 or head[:2] != b"PK":
                raise ValueError("File is not a valid PPTX (bad magic bytes)")

            from pptx import Presentation
            prs = Presentation(local_path)
            placeholders_map = {}
            slide_width = prs.slide_width
            slide_height = prs.slide_height

            for slide_idx, slide in enumerate(prs.slides):
                ids_before = set(placeholders_map.keys())
                for shape in slide.shapes:
                    extract_placeholders(shape, slide_width, slide_height, placeholders_map, id_counter)
                for ph_id, meta in placeholders_map.items():
                    if ph_id not in ids_before and 'slide_index' not in meta:
                        meta['slide_index'] = slide_idx

            sys.stderr.write(f"Detected {len(placeholders_map)} placeholder(s)\n")

            print(json.dumps({
                "success": True,
                "file_type": "pptx",
                "placeholders": list(placeholders_map.keys()),
                "placeholder_mappings": placeholders_map,
                "slide_width": slide_width,
                "slide_height": slide_height
            }))

    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()