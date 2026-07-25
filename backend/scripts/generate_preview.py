import sys
import json
import os
import re
import uuid
import time
import glob
import shutil
import platform
import subprocess
import itertools
from pptx import Presentation
from pptx.oxml.ns import qn
from pptx.util import Pt
from pptx.dml.color import RGBColor

PLACEHOLDER_RE = re.compile(r"\{\{.*?\}\}", re.DOTALL)


def _apply_run_style(run, style):
    """
    Applies the reviewer/contributor-set schema style (color, bold, italic,
    underline, font_family, font_size) onto the run that just received the
    replacement text. Previously this script only ever touched run.text -
    style fields recorded in the schema (task_schema_drafts) were captured
    and shown to reviewers as metadata but never actually written into any
    generated pptx or rendered image, so a reviewer could approve a task
    showing "color: #ffffff" while every real preview/export still used
    whatever color the original template author happened to use.
    Every field is optional and independently applied; a missing/invalid
    value is simply skipped rather than raising, since a bad style value
    shouldn't block the (more important) text substitution from landing.
    """
    if not style:
        return

    color = style.get("color")
    if isinstance(color, str):
        hex_val = color.lstrip("#")
        if re.fullmatch(r"[0-9a-fA-F]{6}", hex_val):
            try:
                run.font.color.rgb = RGBColor.from_string(hex_val.upper())
            except Exception:
                pass

    if "bold" in style and style["bold"] is not None:
        run.font.bold = bool(style["bold"])
    if "italic" in style and style["italic"] is not None:
        run.font.italic = bool(style["italic"])
    if "underline" in style and style["underline"] is not None:
        run.font.underline = bool(style["underline"])

    font_family = style.get("font_family")
    if isinstance(font_family, str) and font_family.strip():
        run.font.name = font_family.strip()

    font_size = style.get("font_size")
    if isinstance(font_size, (int, float)) and font_size > 0:
        try:
            run.font.size = Pt(float(font_size))
        except Exception:
            pass


def replace_in_shape(shape, replacements, id_counter):
    # NOTE: this recursion order (groups -> table -> text_frame) MUST match
    # detect_placeholders.py's extract_placeholders() exactly, and the table
    # loop below must skip spanned/merged cells exactly the same way it
    # does - otherwise the shared id_counter drifts out of sync and a
    # replacement value ends up applied to the wrong placeholder. See the
    # ID SCHEME note in detect_placeholders.py's main().
    if hasattr(shape, "shapes"):
        for s in shape.shapes:
            replace_in_shape(s, replacements, id_counter)

    if hasattr(shape, "table"):
        for row in shape.table.rows:
            for cell in row.cells:
                if getattr(cell, "is_spanned", False):
                    continue
                if hasattr(cell, "text_frame"):
                    _replace_in_text_frame(cell.text_frame, replacements, id_counter)

    if hasattr(shape, "text_frame") and not hasattr(shape, "table"):
        _replace_in_text_frame(shape.text_frame, replacements, id_counter)


def _replace_in_text_frame(text_frame, replacements, id_counter):
    # Mirrors detect_placeholders.py's _extract_from_text_frame: join ALL
    # paragraphs in this frame into one block before matching, instead of
    # paragraph-by-paragraph. This has to match detection exactly, because
    # detection now assigns ph_N ids by scanning the SAME joined block - if
    # this function scanned paragraph-by-paragraph instead, a placeholder
    # that was split across a hard-Enter paragraph break (see the ST-014
    # template case) would either be missed here, or would consume the
    # id_counter differently than detection did, silently misaligning every
    # ph_N after it for the rest of the document.
    paragraphs = list(text_frame.paragraphs)
    if not paragraphs:
        return

    original_texts = [p.text for p in paragraphs]
    full_text = "\n".join(original_texts)

    if not PLACEHOLDER_RE.search(full_text):
        return

    # Precompute each original paragraph's [start, end) offset within
    # full_text, so that once we know WHERE in full_text a given {{...}}
    # match started, we can tell which paragraph it belongs to - needed
    # below to know which paragraph's surviving run should receive that
    # placeholder's style (color/bold/italic/font/size).
    boundaries = []
    offset = 0
    for t in original_texts:
        boundaries.append((offset, offset + len(t)))
        offset += len(t) + 1  # +1 accounts for the '\n' join separator

    # paragraph index -> style dict for the (last) placeholder matched in
    # that paragraph. Same-paragraph-collapses-to-one-run limitation
    # already existed before this change (see the run-pruning loop below);
    # this just carries style along for the ride using the same
    # one-style-per-paragraph assumption.
    para_style = {}

    # Walks matches in this frame in the SAME left-to-right order
    # detect_placeholders.py's regex found them in, pulling the next
    # sequential ph_N id from the shared counter for each one - so the
    # Nth {{...}} encountered here is always the same placeholder that
    # was assigned ph_N during detection, with no need to compare text.
    def _sub(match):
        ph_id = f"ph_{next(id_counter)}"
        entry = replacements.get(ph_id)
        if entry is None:
            # No replacement supplied for this id - leave the original
            # {{...}} text in place rather than silently blanking it, so a
            # missing mapping is visible/debuggable instead of invisible.
            return match.group(0)

        # `entry` can be a plain string (legacy/blank-preview callers,
        # e.g. the Dashtool's base eyedropper preview) or a
        # {text, color, bold, italic, underline, font_family, font_size}
        # object (styled preview / real export callers). Both are
        # supported so existing callers don't break.
        if isinstance(entry, dict):
            value = entry.get("text")
            style = {
                k: entry.get(k)
                for k in ("color", "bold", "italic", "underline", "font_family", "font_size")
                if entry.get(k) is not None
            }
        else:
            value = entry
            style = None

        if style:
            match_start = match.start()
            for para_idx, (start, end) in enumerate(boundaries):
                if start <= match_start <= end:
                    para_style[para_idx] = style
                    break

        return str(value) if value is not None else ""

    new_full_text = PLACEHOLDER_RE.sub(_sub, full_text)

    if new_full_text == full_text and not para_style:
        return

    # Splitting on '\n' recovers the correct NEW paragraph boundaries
    # automatically: any '\n' that originally sat INSIDE a {{...}} match
    # (i.e. a placeholder that was split across a hard-Enter paragraph
    # break) got consumed as part of that match - since PLACEHOLDER_RE is
    # DOTALL, the whole match including that '\n' was replaced in one go -
    # so it's simply gone from new_full_text. That's exactly the "these
    # paragraphs were really one placeholder, merge them" case, and it
    # falls out of the string split with no extra bookkeeping. Any '\n'
    # that sat OUTSIDE every match is untouched and survives.
    new_paragraph_texts = new_full_text.split('\n')

    for i, new_text in enumerate(new_paragraph_texts):
        if i >= len(paragraphs):
            # Replacement text introduced more line breaks than there were
            # original paragraphs (e.g. a submitted VALUE itself contains a
            # literal newline). Fold any overflow into the last real
            # paragraph rather than fabricating new XML paragraph elements.
            last_paragraph = paragraphs[-1]
            if last_paragraph.runs:
                last_run = last_paragraph.runs[-1]
                last_run.text = (last_run.text or '') + '\n' + new_text
            continue

        paragraph = paragraphs[i]
        if paragraph.runs:
            first_run = paragraph.runs[0]
            first_run.text = new_text
            for j in range(len(paragraph.runs) - 1, 0, -1):
                paragraph._p.remove(paragraph.runs[j]._r)
            if i in para_style:
                _apply_run_style(first_run, para_style[i])
        # Paragraphs with no runs at all have no XML element to safely
        # attach new text to - nothing to do for those.

    # Any original paragraphs beyond the new (possibly shorter) list were
    # merged into an earlier one by the substitution above - remove their
    # XML entirely so the merge is real; otherwise their stale leftover
    # text (including the other half of the original {{...}}) would still
    # render on the slide.
    for paragraph in paragraphs[len(new_paragraph_texts):]:
        parent = paragraph._p.getparent()
        if parent is not None:
            parent.remove(paragraph._p)


def reset_stale_autofit(shape):
    """
    PowerPoint caches the computed 'shrink to fit' result on a text box as
    <a:normAutofit fontScale="..." lnSpcReduction="..."/>. When PowerPoint
    OPENS a file via COM automation it does NOT automatically recompute this
    the moment the file loads - it keeps showing the cached scale until the
    text box is edited/touched. Since we just replaced text moments ago, that
    cached value is stale (computed for the OLD text). We strip it so
    PowerPoint recalculates fit against the actual current text before we
    export the slide image.
    """
    if hasattr(shape, "shapes"):
        for s in shape.shapes:
            reset_stale_autofit(s)

    if hasattr(shape, "table"):
        for row in shape.table.rows:
            for cell in row.cells:
                if hasattr(cell, "text_frame"):
                    _reset_autofit_on_text_frame(cell.text_frame)

    if hasattr(shape, "text_frame"):
        _reset_autofit_on_text_frame(shape.text_frame)


def _reset_autofit_on_text_frame(text_frame):
    txBody = text_frame._txBody
    bodyPr = txBody.find(qn('a:bodyPr'))
    if bodyPr is None:
        return
    normAutofit = bodyPr.find(qn('a:normAutofit'))
    if normAutofit is None:
        return
    if 'fontScale' in normAutofit.attrib:
        del normAutofit.attrib['fontScale']
    if 'lnSpcReduction' in normAutofit.attrib:
        del normAutofit.attrib['lnSpcReduction']


def export_slides_with_powerpoint(pptx_path, output_dir, file_id, slide_width_emu, slide_height_emu, target_long_edge_px=1920):
    """
    Drives real PowerPoint via COM to export every slide as a PNG. This
    renders through PowerPoint's actual layout engine (autofit, table
    geometry, gradients, etc.) instead of LibreOffice's approximation - the
    same engine Google Slides' PPTX import/export targets, so this should
    track the Google Slides preview much more closely.

    IMPORTANT: width_px/height_px are derived from the slide's own aspect
    ratio (slide_width_emu / slide_height_emu), NOT hardcoded to 1920x1080.
    detect_placeholders.py computes every placeholder's left/top/width/height
    as a PERCENTAGE of that same slide_width/slide_height. Exporting at a
    fixed 16:9 canvas would make PowerPoint letterbox/pad any slide that
    isn't 16:9 (4:3, custom sizes), causing the percentage-based overlay
    boxes to drift off the real content. Exporting at the slide's actual
    ratio keeps the two in sync regardless of slide size.

    Requirements:
      - Must run on Windows with PowerPoint installed.
      - Must run in a thread/process where COM has been initialized
        (pythoncom.CoInitialize()) if this isn't the main thread - see note
        in main().
      - PowerPoint COM automation is only officially supported with an
        interactive desktop session. On a headless server/service account
        this can fail to launch; if that happens the usual fix is running
        the worker under a session that has an active desktop, or via a
        scheduled task configured to "run only when user is logged on".
    """
    import comtypes.client

    aspect_ratio = slide_width_emu / slide_height_emu
    if aspect_ratio >= 1:
        width_px = target_long_edge_px
        height_px = round(target_long_edge_px / aspect_ratio)
    else:
        height_px = target_long_edge_px
        width_px = round(target_long_edge_px * aspect_ratio)

    powerpoint = comtypes.client.CreateObject("PowerPoint.Application")
    img_files = []
    presentation = None
    try:
        presentation = powerpoint.Presentations.Open(
            os.path.abspath(pptx_path),
            ReadOnly=True,
            Untitled=False,
            WithWindow=False,
        )

        # Give PowerPoint a beat to finish laying out text boxes/autofit
        # after opening before we export - avoids exporting mid-layout.
        time.sleep(0.5)

        for idx in range(1, presentation.Slides.Count + 1):
            slide = presentation.Slides.Item(idx)
            target = f"{file_id}_slide{idx}.png"
            out_path = os.path.join(output_dir, target)
            slide.Export(out_path, "PNG", width_px, height_px)
            img_files.append(target)

    finally:
        if presentation is not None:
            presentation.Close()
        powerpoint.Quit()

    return img_files


def export_slides_with_libreoffice(pptx_path, output_dir, file_id, slide_width_emu, slide_height_emu, target_long_edge_px=1920):
    """
    Linux/Mac equivalent of export_slides_with_powerpoint(). No PowerPoint
    or comtypes available on Render's container, so this drives LibreOffice
    headless instead: pptx -> pdf, then pdf -> one PNG per page via
    pdftoppm. Same aspect-ratio-preserving sizing as the Windows path, so
    the percentage-based placeholder overlays detect_placeholders.py
    produces stay aligned with the actual exported image regardless of
    which path rendered it.

    Requirements: SOFFICE_BIN and PDFTOPPM_BIN must point at real
    executables (already installed in the Dockerfile via `libreoffice` and
    `poppler-utils`; defaults below assume both are on PATH).
    """
    soffice_bin = os.environ.get("SOFFICE_BIN", "soffice")
    pdftoppm_bin = os.environ.get("PDFTOPPM_BIN", "pdftoppm")

    aspect_ratio = slide_width_emu / slide_height_emu
    if aspect_ratio >= 1:
        width_px = target_long_edge_px
        height_px = round(target_long_edge_px / aspect_ratio)
    else:
        height_px = target_long_edge_px
        width_px = round(target_long_edge_px * aspect_ratio)

    # 1) pptx -> pdf. LibreOffice writes <basename>.pdf into --outdir using
    # the input file's own basename, so we can't choose the pdf's name
    # directly - just read it back out afterward.
    convert_result = subprocess.run(
        [
            soffice_bin,
            "--headless",
            "--norestore",
            "--convert-to", "pdf",
            "--outdir", output_dir,
            pptx_path,
        ],
        capture_output=True,
        text=True,
        timeout=90,
    )
    if convert_result.returncode != 0:
        raise RuntimeError(
            f"LibreOffice pptx->pdf conversion failed: "
            f"{convert_result.stderr.strip() or convert_result.stdout.strip()}"
        )

    pdf_name = os.path.splitext(os.path.basename(pptx_path))[0] + ".pdf"
    pdf_path = os.path.join(output_dir, pdf_name)
    if not os.path.exists(pdf_path):
        raise RuntimeError(f"LibreOffice did not produce expected pdf: {pdf_path}")

    # 2) pdf -> one png per page. Use a throwaway prefix so pdftoppm's own
    # page-numbering scheme (which zero-pads inconsistently depending on
    # page count) never has to match our f"{file_id}_slide{idx}.png"
    # naming directly - we rename after, in sorted page order instead.
    raw_prefix = os.path.join(output_dir, f"{file_id}_raw")
    toppm_result = subprocess.run(
        [
            pdftoppm_bin,
            "-png",
            "-scale-to-x", str(width_px),
            "-scale-to-y", str(height_px),
            pdf_path,
            raw_prefix,
        ],
        capture_output=True,
        text=True,
        timeout=90,
    )
    if toppm_result.returncode != 0:
        raise RuntimeError(
            f"pdftoppm pdf->png conversion failed: "
            f"{toppm_result.stderr.strip() or toppm_result.stdout.strip()}"
        )

    raw_pages = sorted(glob.glob(f"{raw_prefix}-*.png"))
    if not raw_pages:
        raise RuntimeError("pdftoppm produced no page images")

    img_files = []
    for idx, raw_page_path in enumerate(raw_pages, start=1):
        target = f"{file_id}_slide{idx}.png"
        target_path = os.path.join(output_dir, target)
        shutil.move(raw_page_path, target_path)
        img_files.append(target)

    if os.path.exists(pdf_path):
        os.remove(pdf_path)

    return img_files


def main():
    try:
        # Invoked by backend/src/routes/templates.js as:
        #   execFile(PYTHON_BIN, [scriptPath, localPath, replacementsJson, outputDir])
        #
        # `replacements` is now keyed by the SAME "ph_N" walk-order ids that
        # detect_placeholders.py assigns (not by placeholder text) - see the
        # ID SCHEME note in that file's main(). This script re-derives the
        # same ids by walking this SAME original pptx in the SAME shape/
        # table/paragraph order, so as long as `local_path` here is the
        # exact, unmodified file that was passed to detect_placeholders.py,
        # every "ph_N" lines up with the correct occurrence automatically.
        if len(sys.argv) < 4:
            raise ValueError(
                "Usage: generate_preview.py <local_pptx_path> <replacements_json> <output_dir>"
            )

        local_path = sys.argv[1]
        replacements = json.loads(sys.argv[2])
        output_dir = sys.argv[3]

        if not os.path.exists(local_path):
            raise ValueError(f"File not found: {local_path}")

        os.makedirs(output_dir, exist_ok=True)

        file_id = str(uuid.uuid4())

        # COM automation requires this thread's apartment to be initialized.
        # Harmless no-op if already initialized (e.g. main thread on some
        # Python/pywin32 setups); required if this script is invoked from a
        # worker thread rather than as its own process. Windows-only - on
        # Linux there's no COM and no pythoncom, and the LibreOffice export
        # path below doesn't need it.
        if platform.system() == "Windows":
            try:
                import pythoncom
                pythoncom.CoInitialize()
            except ImportError:
                pass

        prs = Presentation(local_path)
        slide_width_emu = prs.slide_width
        slide_height_emu = prs.slide_height

        id_counter = itertools.count()
        for slide in prs.slides:
            for shape in slide.shapes:
                replace_in_shape(shape, replacements, id_counter)
                reset_stale_autofit(shape)

        out_pptx_name = f"{file_id}.pptx"
        out_pptx_path = os.path.join(output_dir, out_pptx_name)
        prs.save(out_pptx_path)
        sys.stderr.write(f"Generated PPTX path: {out_pptx_path}\n")

        # Pass the SAME slide_width/slide_height that detect_placeholders.py
        # uses for its percentage math, so the export canvas and the overlay
        # coordinate space always agree - no separate "guess the aspect
        # ratio" logic living in two different scripts.
        if platform.system() == "Windows":
            img_files = export_slides_with_powerpoint(
                out_pptx_path, output_dir, file_id, slide_width_emu, slide_height_emu
            )
            sys.stderr.write(f"Exported {len(img_files)} slide image(s) via PowerPoint COM\n")
        else:
            img_files = export_slides_with_libreoffice(
                out_pptx_path, output_dir, file_id, slide_width_emu, slide_height_emu
            )
            sys.stderr.write(f"Exported {len(img_files)} slide image(s) via LibreOffice\n")

        if not img_files:
            raise RuntimeError("No slide images were produced")

        if os.path.exists(out_pptx_path):
            os.remove(out_pptx_path)

        print(json.dumps({
            "success": True,
            "fileName": img_files[0],
            "fileNames": img_files,
        }))

    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()