'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, Pipette, Save, Check, AlertCircle, Bold, Italic, Underline, X, ExternalLink } from 'lucide-react';
import Image from 'next/image';
import { detectPlaceholders as apiDetectPlaceholders, generateTaskPreview, fetchSchemaDraft, uploadPreviewImage } from '@/lib/api';

// ─────────────────────────────────────────────────────────────────────────────
// Reviewer/QA schema-authoring modal.
//
// Pass it `task` (the contributor task object — needs at least `fileId` and
// `fileName`) and `onClose`, and it fetches its own placeholder detection +
// base preview image via the backend's fileId-based, ownership-checked
// endpoints (@/lib/api). That means it drops into contributor/page.jsx with
// the same wiring pattern as TaskCard's other actions.
//
// Flow:
//   1. Reviewer clicks "Edit Here" on a task -> this modal opens
//   2. Placeholders are detected via detectPlaceholders(task.fileId), which
//      hits POST /api/tasks/detect-placeholders on the backend
//   3. If this task already has a saved schema draft (re-reviewing),
//      fetchSchemaDraft(task.fileId) is used to pre-fill the draft
//   4. For color: click "Pick color" then click on the slide -> samples that
//      pixel. Or use the native eyedropper if the browser supports it.
//   5. For font size: chip options are computed per-placeholder from that
//      placeholder's actual box size on the slide (see getSizeOptionsForBox
//      below), capped at 20pt. Click a size chip to preview it live on the
//      slide, check its box once it visually fits -> gets added to
//      tested_sizes.
//   6. Bold/Italic/Underline are real checkboxes, recording pass/fail state
//   7. "Review" saves the draft and opens a read-only summary overlay. From
//      there the reviewer either goes "Back to edit" or hits "Continue &
//      submit metadata" — that overlay is now the ONLY path to submission,
//      so there's exactly one way to submit, not two.
//
// Layout notes (full-screen pass):
//   - Modal is `fixed inset-0` (already full viewport) but the right panel
//     now has a fixed header + scrollable body + sticky footer so Save/
//     Submit are always reachable without hunting for a scrollbar.
//   - The slide-preview container gets `container-type: inline-size`
//     (via the `.slide-canvas` class in globals.css) so the `cqw`-based
//     overlay font sizing actually has a containment context to resolve
//     against — without it the browser has nothing to size relative to.
//   - Chip rows (style / font family / font size) moved from `flex-wrap`
//     to CSS grid so every chip gets a consistent width instead of
//     wrapping unpredictably and overlapping the "Tested" sub-checkbox.
//
// Font size chip logic:
//   - Sizes are NOT a fixed list anymore. Each placeholder's chip options
//     are derived from its own box height (`placeholderMappings[ph].height`,
//     a % of slide height), via getSizeOptionsForBox(). A small box gets a
//     small range (e.g. 10/12/14/16), a larger box gets a bigger range
//     (e.g. 16/18/20) — but nothing ever exceeds 20pt, and nothing goes
//     below 8pt. This replaces the old flat FONT_SIZES-for-everyone chip
//     list, which offered irrelevant sizes regardless of how big the
//     placeholder actually was on that specific template.
//
// Default sample text:
//   - On open, `sampleTextByPh` is pre-seeded with the REAL authored
//     placeholder content — detect_placeholders.py now returns each
//     placeholder's actual wrapped sentence as `mapping.content` (assigned
//     against a stable "ph_N" id, not the text itself — see that file's
//     main() for why). A Lorem Ipsum rule set (getFallbackSampleText) only
//     kicks in as a fallback if content is somehow empty. This is a QA/
//     testing convenience only: sampleTextByPh is never part of the saved
//     schema payload (handleSave only reads schemaDraft), and reviewers
//     can still edit or "Clear" it per placeholder like any other typed
//     sample text.
//
// Step persistence (survives a hard refresh):
//   - `step` ('preview' | 'reviewPreview' | 'deckCheck' | 'metadata') is
//     mirrored into sessionStorage under a per-task key, so refreshing the
//     page while sitting on e.g. the metadata screen re-opens on that same
//     screen instead of snapping back to step 1. This ONLY restores which
//     screen inside the modal is showing — the parent page (contributor/
//     admin dashboard) is responsible for remembering *which task* to
//     re-open the modal with at all (see contributor/page.jsx's ?task=
//     URL param); this component has no way to know that on its own.
//   - The saved step is cleared once a schema is actually submitted, and
//     whenever the modal is closed, so a stale mid-flow step never lingers
//     for a task that's done or was abandoned.
//
// Title / Tags (new):
//   - `title` and `tags` are real top-level columns on the destination row
//     (e.g. public."Steps".title / .tags) — NOT part of the `schema` jsonb
//     blob that `placeholders` lives in. They're captured on Screen 1
//     (the same screen as the preview image, since all three describe the
//     template as a whole rather than any one placeholder) and sent as
//     top-level fields on the handleSave payload (`payload.title`,
//     `payload.tags`), the same way `previewImage.url` is already sent
//     top-level rather than nested inside `placeholders`. Whatever consumes
//     onSaveSchema's payload is responsible for writing these to the
//     `title` / `tags` columns directly.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_FONT_SIZE = 20;
const MIN_FONT_SIZE = 8;
const FONT_FAMILIES = ['Calibri', 'Arial', 'Georgia', 'Verdana', 'Trebuchet MS', 'Times New Roman'];

const FONT_SIZE_PRESETS = {
  title: [20, 18, 16, 14],
  subtitle: [18, 16, 14, 12],
  description: [12, 10,9,8],
  bullet: [14, 12, 10, 8],
  caption: [12, 10, 9, 8],
  label: [14, 12, 10, 8],
  default: [16, 14, 12, 10],
};

// sessionStorage key helper — one entry per task so switching tasks (or a
// stale entry from a previous session) never bleeds into another task's
// restored step.
const STEP_STORAGE_PREFIX = 'schemaEditorStep:';

function readStoredStep(fileId) {
  if (typeof window === 'undefined' || !fileId) return null;
  try {
    return sessionStorage.getItem(`${STEP_STORAGE_PREFIX}${fileId}`);
  } catch {
    return null;
  }
}

function writeStoredStep(fileId, step) {
  if (typeof window === 'undefined' || !fileId) return;
  try {
    sessionStorage.setItem(`${STEP_STORAGE_PREFIX}${fileId}`, step);
  } catch {
    // sessionStorage unavailable (private mode, quota, etc.) — non-fatal,
    // refresh-restore just won't work this time.
  }
}

function clearStoredStep(fileId) {
  if (typeof window === 'undefined' || !fileId) return;
  try {
    sessionStorage.removeItem(`${STEP_STORAGE_PREFIX}${fileId}`);
  } catch {
    // no-op
  }
}

// Extracts a raw Google Drive file ID from either a bare ID (as fileId
// sometimes already is) or a Drive/Slides link — mirrors the backend's
// extractDriveId() in config/driveFiles.js. Used only to build the Slides
// embed URL on the "check the deck" step; never sent to any API.
function extractDriveIdForEmbed(fileId, driveLink) {
  if (/^[a-zA-Z0-9_-]{20,}$/.test(fileId || '')) return fileId;
  const link = String(driveLink || '');
  const m =
    link.match(/\/d\/([a-zA-Z0-9_-]{20,})/) ||
    link.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : null;
}

function getFontSizePreset(role = 'default') {
  return FONT_SIZE_PRESETS[role] || FONT_SIZE_PRESETS.default;
}


// Standard PowerPoint widescreen (16:9) slide dimensions in points.
// detect_placeholders.py's bounding boxes are percentages of slide width/
// height, so converting a placeholder's box to points lets us compare it
// against real text metrics on equal footing.
const SLIDE_WIDTH_PT = 960; // 13.333in * 72pt/in
const SLIDE_HEIGHT_PT = 540; // 7.5in * 72pt/in

// Single reusable offscreen canvas for text measurement — avoids creating
// a new canvas element on every keystroke/render.
let _measureCtx = null;
function getMeasureCtx() {
  if (typeof document === 'undefined') return null;
  if (!_measureCtx) {
    _measureCtx = document.createElement('canvas').getContext('2d');
  }
  return _measureCtx;
}

// Finds the largest font size (<= maxSize, >= minSize) at which `text`
// actually wraps and fits inside the placeholder's real box — instead of
// guessing from box height alone. This is what made sizing inconsistent
// before: a short-wide box and a tall-narrow box with the same height%
// need very different font sizes, and only measuring real text width vs.
// box width (not just height) captures that.
//
// Word-wraps `text` at the candidate size using canvas measureText (same
// mechanism the browser itself uses), stacks the resulting lines, and
// checks whether the total block height fits the box height. Walks sizes
// from maxSize down to minSize and returns the first that fits.
function computeFitSize({ text, mapping, fontFamily, isBold, isItalic, minSize = MIN_FONT_SIZE, maxSize = MAX_FONT_SIZE }) {
  const ctx = getMeasureCtx();
  if (!ctx || !mapping) return maxSize;

  const boxWidthPt = ((mapping.width || 20) / 100) * SLIDE_WIDTH_PT;
  const boxHeightPt = ((mapping.height || 6) / 100) * SLIDE_HEIGHT_PT;

  const words = (text || 'Sample').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) words.push('Sample');

  const fitsAt = (size) => {
    ctx.font = `${isItalic ? 'italic ' : ''}${isBold ? '700' : '400'} ${size}px ${fontFamily || 'Arial'}`;
    const lineHeight = size * 1.2;
    let lines = 1;
    let currentWidth = 0;
    for (const word of words) {
      const wordWidth = ctx.measureText(word + ' ').width;
      if (currentWidth + wordWidth > boxWidthPt && currentWidth > 0) {
        lines += 1;
        currentWidth = wordWidth;
      } else {
        currentWidth += wordWidth;
      }
    }
    return lines * lineHeight <= boxHeightPt;
  };

  for (let size = maxSize; size >= minSize; size--) {
    if (fitsAt(size)) return size;
  }
  return minSize;
}

// Builds the chip list as a small step-down range from the computed fit
// size — e.g. fitMax=18 -> [12, 14, 16, 18] — so every option shown is at
// or below the size that's actually proven to fit. Clamped, deduped, and
// always capped at MAX_FONT_SIZE.
function buildSizeRange(fitMax) {
  const raw = [fitMax - 6, fitMax - 4, fitMax - 2, fitMax];
  const clamped = raw.map((s) => Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, s)));
  const unique = [...new Set(clamped)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : [MIN_FONT_SIZE];
}

// Convenience wrapper used wherever we just need "the chip range for this
// placeholder right now" from its current text/style state.
function getSizeOptionsForPlaceholder({ mapping, text, fontFamily, isBold, isItalic }) {
  const fitMax = computeFitSize({ text, mapping, fontFamily, isBold, isItalic });
  return buildSizeRange(fitMax);
}

// Before a reviewer types anything into the sample-text box, the initial
// fit-check needs *some* proxy text — and the placeholder's short label
// (e.g. "Description 1") badly understates real content length, so a big
// description box would start out showing an inflated "fits great!" size
// until someone types the actual paragraph. To avoid that misleading
// first impression, boxes tall enough to plausibly hold multi-line/body
// content get a representative paragraph as their default proxy text
// instead of the short label — driven by the box's own height (which
// we already trust), not by guessing the placeholder's role from its name.
const MULTILINE_SAMPLE_TEXT =
  'This is sample paragraph content used to preview how longer text will fit inside this placeholder area.';
const MULTILINE_HEIGHT_THRESHOLD_PCT = 8;

function pickDefaultFitText(mapping, label) {
  const heightPct = mapping?.height || 0;
  return heightPct >= MULTILINE_HEIGHT_THRESHOLD_PCT ? MULTILINE_SAMPLE_TEXT : label;
}

// ── Lorem Ipsum: EMERGENCY FALLBACK ONLY ────────────────────────────────────
// Now that detect_placeholders.py returns the real authored placeholder
// text as `mapping.content`, that real content is the primary source for
// sampleTextByPh (see the detect effect below) — this rule-based Lorem
// Ipsum generator only kicks in if a placeholder's content is somehow
// empty. Matched against the CONTENT text now, not the placeholder id
// (`ph` is an opaque "ph_N" id assigned by walk order — see
// detect_placeholders.py's main() for why — it carries no words to match
// against anymore).
const SAMPLE_TEXT_RULES = [
  { match: /title|heading|header/i, text: 'Lorem Ipsum Dolor Sit Amet' },
  { match: /desc|body|paragraph/i, text:
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua, ut enim ad minim veniam.' },
  { match: /option|choice|item/i, text: 'Lorem Ipsum Option' },
  { match: /subtitle|subtext|tagline/i, text: 'Lorem Ipsum Subtitle Text' },
  { match: /label|tag|badge/i, text: 'Lorem Tag' },
  { match: /cta|button/i, text: 'Learn More' },
  { match: /name/i, text: 'Lorem Ipsum Name' },
  { match: /content|text/i, text:
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.' },
];
const SAMPLE_TEXT_FALLBACK = 'Lorem Ipsum';

// contentText = mapping.content (the real placeholder text), NOT the ph id.
function getFallbackSampleText(contentText) {
  const rule = SAMPLE_TEXT_RULES.find(({ match }) => match.test(contentText || ''));
  return rule ? rule.text : SAMPLE_TEXT_FALLBACK;
}

// Display label is now just the real content, lightly cleaned up — no more
// title-casing/underscore-splitting needed since this is already authored
// text, not a synthetic key like "point_1_description".
function formatPlaceholderLabel(contentText) {
  return (contentText || '').trim() || '(empty placeholder)';
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ── Placeholder reading-order sorting ───────────────────────────────────────
// Same grouping/row-clustering approach as before, but now matched against
// mapping.content (the real placeholder text) instead of the placeholder id
// — the id is an opaque "ph_N" walk-order string with no words in it to
// match against, so all the role-detection has to run on the actual text.
const GROUP_KEY_STOPWORDS = new Set([
  'title', 'heading', 'header',
  'description', 'desc', 'body', 'paragraph',
  'option', 'choice', 'item',
  'subtitle', 'subtext', 'tagline',
  'label', 'tag', 'badge',
  'cta', 'button',
  'content', 'text',
  'of', 'goes', 'here', 'the', 'a', 'an', 'is', 'for', 'field',
  'type', 'enter', 'your', 'this', 'value', 'placeholder',
]);

function getGroupKey(contentText) {
  const normalized = (contentText || '').trim().toLowerCase();
  const tokens = normalized.split(/[\s_-]+/).filter(Boolean);
  const coreTokens = tokens.filter((t) => !GROUP_KEY_STOPWORDS.has(t));
  const keyTokens = coreTokens.length > 0 ? coreTokens : tokens;
  return keyTokens.join('_') || normalized || Math.random().toString(36);
}

function isSecondaryPlaceholder(contentText) {
  return /desc|body|paragraph|subtitle|subtext|tagline|tag|badge/i.test(contentText || '');
}

const ROW_TOP_TOLERANCE = 4;

// Sorts placeholder IDS (ph_N) into reading order — primary field before its
// secondary field (title before description), then row-by-row top-to-
// bottom, then left-to-right within a row, slide by slide. `mappings` is
// keyed by the same ph_N ids and each entry carries `.content` (the real
// text used for grouping/role-detection) plus position (`slide_index`,
// `top`, `left`).
function sortPlaceholdersByReadingOrder(placeholderIds, mappings) {
  const round1 = (n) => Math.round((n ?? 0) * 10) / 10;

  const groups = new Map(); // groupKey -> ph_id[]
  placeholderIds.forEach((phId) => {
    const content = mappings?.[phId]?.content || '';
    const key = getGroupKey(content);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(phId);
  });

  groups.forEach((members) => {
    members.sort((a, b) => {
      const aSecondary = isSecondaryPlaceholder(mappings?.[a]?.content) ? 1 : 0;
      const bSecondary = isSecondaryPlaceholder(mappings?.[b]?.content) ? 1 : 0;
      if (aSecondary !== bSecondary) return aSecondary - bSecondary;

      const ma = mappings?.[a] || {};
      const mb = mappings?.[b] || {};
      const topA = round1(ma.top);
      const topB = round1(mb.top);
      if (topA !== topB) return topA - topB;
      return round1(ma.left) - round1(mb.left);
    });
  });

  const groupEntries = [...groups.entries()].map(([key, members]) => {
    const primaryId = members[0];
    const m = mappings?.[primaryId] || {};
    return {
      key,
      members,
      slide: m.slide_index ?? 0,
      top: m.top ?? 0,
      left: m.left ?? 0,
    };
  });

  const bySlide = new Map();
  groupEntries.forEach((entry) => {
    if (!bySlide.has(entry.slide)) bySlide.set(entry.slide, []);
    bySlide.get(entry.slide).push(entry);
  });

  const orderedSlides = [...bySlide.keys()].sort((a, b) => a - b);
  const orderedGroupEntries = [];

  orderedSlides.forEach((slideIndex) => {
    const entries = bySlide.get(slideIndex);
    entries.sort((a, b) => a.top - b.top);

    const rows = [];
    let currentRow = [];
    let currentRowTop = null;

    entries.forEach((entry) => {
      if (currentRow.length === 0 || Math.abs(entry.top - currentRowTop) <= ROW_TOP_TOLERANCE) {
        currentRow.push(entry);
        currentRowTop = currentRow.reduce((sum, e) => sum + e.top, 0) / currentRow.length;
      } else {
        rows.push(currentRow);
        currentRow = [entry];
        currentRowTop = entry.top;
      }
    });
    if (currentRow.length) rows.push(currentRow);

    rows.forEach((row) => row.sort((a, b) => a.left - b.left));
    rows.forEach((row) => orderedGroupEntries.push(...row));
  });

  return orderedGroupEntries.flatMap((g) => g.members);
}

export default function TemplateSchemaEditorModal({
  task,
  onClose,
  onSaveSchema,
  // ── Admin QA mode ─────────────────────────────────────────────────────
  // When true, the footer swaps "Save draft / Submit for approval" for
  // "Approve / Reject" and calls onApprove/onReject instead of
  // onSaveSchema. Everything else (detection, prefill from the
  // contributor's saved draft, live preview, style/font/size tools) is
  // identical — the admin gets the exact same view the contributor built,
  // so they can actually verify the metadata rather than guessing from a
  // raw slide.
  reviewMode = false,
  onApprove,
  onReject,
}) {
  // ── Detection state (mirrors TemplatePreviewModal's pattern) ────────────
  const [detectedPlaceholders, setDetectedPlaceholders] = useState([]);
  const [placeholderMappings, setPlaceholderMappings] = useState({});
  const [isDetecting, setIsDetecting] = useState(false);
  const [detectError, setDetectError] = useState('');

  const [basePreviewUrl, setBasePreviewUrl] = useState(null);
  const [isBasePreviewLoading, setIsBasePreviewLoading] = useState(false);

  // ── Preview image: contributor-uploaded cover image ───────────────────────
  // Auto-generate was removed — a preview image is now always a manual
  // upload, required before a template can be saved. The upload itself is
  // deferred until Save draft / Submit for approval (handleSave) is
  // clicked — NOT the moment a file is picked — so re-picking a file while
  // deciding doesn't fire repeated uploads, and nothing gets written to
  // Storage for a task that never actually gets saved.
  //   manualPreviewFile      -> the raw File, staged but not yet uploaded
  //   manualPreviewLocalUrl  -> local object-URL for the on-screen thumbnail
  //   manualPreviewUrl       -> the real Storage URL, set only once
  //                             handleSave has actually uploaded the file
  //                             (or restored from a previously-saved draft)
  const [manualPreviewFile, setManualPreviewFile] = useState(null);
  const [manualPreviewLocalUrl, setManualPreviewLocalUrl] = useState(null);
  const [manualPreviewUrl, setManualPreviewUrl] = useState(null);
  const [isUploadingPreview, setIsUploadingPreview] = useState(false);
  const [previewUploadError, setPreviewUploadError] = useState('');

  // ── Template title / tags ──────────────────────────────────────────────
  // These map to real top-level columns on the destination row (e.g.
  // public."Steps".title / .tags) — NOT part of the `schema` jsonb blob
  // that `placeholders` lives in. Captured on the same screen as the
  // preview image since all three describe the template as a whole.
  //   templateTitle  -> plain string, goes to the `title` column
  //   templateTags   -> array of strings in UI state; handleSave sends the
  //                     array as-is on the payload (`payload.tags`) — if
  //                     your `tags` column is a comma-separated text
  //                     column rather than an array/jsonb column, join it
  //                     with ', ' wherever the payload is actually written
  //                     to Supabase.
  const [templateTitle, setTemplateTitle] = useState('');
  const [templateTags, setTemplateTags] = useState([]);
  const [tagInputValue, setTagInputValue] = useState('');

  // ── Contributor / admin flow step ─────────────────────────────────────
  // 'preview'       -> contributor's own screen: choose/upload the cover
  //                    image shown on the website's template gallery (the
  //                    image a user clicks to open the fill-in-content
  //                    flow), plus the template's title and tags. Not part
  //                    of the placeholder/metadata schema.
  // 'reviewPreview' -> admin-only: read-only view of the contributor's
  //                    already-uploaded cover image (+ title/tags), shown
  //                    before slide+metadata — mirrors 'preview' but
  //                    nothing to pick.
  // 'metadata'      -> the existing two-column placeholder editor.
  //
  // Initialized from sessionStorage (per task.fileId) so a hard refresh
  // while on e.g. 'metadata' re-opens there instead of resetting to step 1.
  // Falls back to the normal default when nothing's stored yet (first-ever
  // open of this task).
  const [step, setStep] = useState(() => {
    const stored = readStoredStep(task?.fileId);
    return stored || (reviewMode ? 'reviewPreview' : 'preview');
  });

  // schemaDraft[ph] = { color, is_bold, is_italic, is_underline, tested_styles,
  //                     font_family, recommended_font_size, tested_sizes: [],
  //                     char_limit, is_multiline, role }
  const [schemaDraft, setSchemaDraft] = useState({});
  const [sampleTextByPh, setSampleTextByPh] = useState({}); // ph -> typed sample content, used to live-test fit on the slide
  const [activeColorPickPh, setActiveColorPickPh] = useState(null); // placeholder currently in "click slide to sample" mode
  const [activeStyleChip, setActiveStyleChip] = useState({});
  const [pickError, setPickError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [draftReview, setDraftReview] = useState(null); // snapshot of schemaDraft shown for review right after "Review", before approval

  // ── Admin QA mode: approve/reject state ──────────────────────────────────
  const [reviewActing, setReviewActing] = useState(null); // null | "approve" | "reject"
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewMessage, setReviewMessage] = useState('');
  const [hasExistingDraft, setHasExistingDraft] = useState(false); // whether a contributor-submitted schema was found and prefilled
  const [draftFetchError, setDraftFetchError] = useState(''); // set only on a genuine fetch failure, distinct from "nothing submitted"

  const canvasCacheRef = useRef({}); // url -> offscreen canvas with pixels drawn, so we don't redraw every click

  // Tracks the previous task's fileId across renders so the detect effect
  // can tell "the task actually changed" apart from "this is the first
  // mount of the same task after a refresh" — only the former should reset
  // `step` back to its default; the latter should leave a restored step
  // alone.
  const prevFileIdRef = useRef(null);

  // ── Portal mount flag ─────────────────────────────────────────────────────
  // The modal is rendered via createPortal straight into document.body (see
  // the bottom of this component) so its `fixed inset-0` is anchored to the
  // real viewport — not to whatever ancestor happens to have a `transform`,
  // `filter`, or `perspective` set (which quietly creates a new containing
  // block for fixed-position descendants and shrinks them to that ancestor's
  // box instead of the screen — e.g. contributor/page.jsx's `<main>` picks
  // up a lingering `transform` from its `.fade-in` entrance animation).
  // `document` doesn't exist during SSR, so we only portal after mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ── Lock body scroll while modal is open ─────────────────────────────────
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    };
  }, []);

  // ── Close on Escape ───────────────────────────────────────────────────────
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !activeColorPickPh) onClose?.();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, activeColorPickPh]);

  // ── Persist the current step for this task ───────────────────────────────
  // Runs on every step change so sessionStorage always reflects where the
  // reviewer currently is — that's what a refresh reads back on remount.
  useEffect(() => {
    if (!task?.fileId) return;
    writeStoredStep(task.fileId, step);
  }, [step, task?.fileId]);

  // ── Detect placeholders + build initial schema draft ─────────────────────
  useEffect(() => {
    setDetectedPlaceholders([]);
    setPlaceholderMappings({});
    setSchemaDraft({});
    setSampleTextByPh({});
    setBasePreviewUrl(null);
    setDetectError('');
    setSaveMessage('');
    setHasExistingDraft(false);
    setDraftFetchError('');

    // Only reset to the default step when the task actually changed (e.g.
    // the reviewer closed this task and opened a different one). On the
    // very first run for a given task — including a fresh mount right
    // after a page refresh — leave `step` exactly as it was initialized
    // above (either the sessionStorage-restored value, or the normal
    // default if nothing was stored). Without this guard, this effect
    // would immediately overwrite a just-restored step back to 'preview'
    // on every mount.
    const isTaskSwitch = prevFileIdRef.current !== null && prevFileIdRef.current !== task?.fileId;
    prevFileIdRef.current = task?.fileId;
    if (isTaskSwitch) {
      setStep(reviewMode ? 'reviewPreview' : 'preview');
    }

    // Reset the preview-image step for the new task. If re-opening a task
    // that already has a saved draft (e.g. resubmitting after rejection),
    // its previously-uploaded cover image is restored below once the
    // draft loads — this is just the clean-slate default.
    setManualPreviewFile(null);
    setManualPreviewLocalUrl((prevUrl) => {
      if (prevUrl && prevUrl.startsWith('blob:')) URL.revokeObjectURL(prevUrl);
      return null;
    });
    setManualPreviewUrl(null);
    setIsUploadingPreview(false);
    setPreviewUploadError('');

    // Reset title/tags for the new task — restored below from the saved
    // draft, if any, once fetchSchemaDraft resolves.
    setTemplateTitle('');
    setTemplateTags([]);
    setTagInputValue('');

    if (!task?.fileId) return;

    let cancelled = false;

    const detectPlaceholders = async () => {
      setIsDetecting(true);

      // If this task already has a saved schema draft (re-reviewing), fetch
      // it so the draft isn't blank. Fetched inside the effect (rather than
      // read off the task prop) because the contributor task list doesn't
      // carry the schema inline — it has to be looked up per-task.
      //
      // NOTE: apiFetch() never throws on a bad HTTP response — a 403/500
      // just resolves as {success:false, error}. So this needs an explicit
      // success check; a bare try/catch around it would silently treat a
      // real backend error exactly the same as "nothing was ever
      // submitted", which is misleading in review mode.
      let existingSchema = {};
      try {
        const draft = await fetchSchemaDraft(task.fileId);
        if (draft?.success === false) {
          console.error('fetchSchemaDraft failed:', draft.status, draft.error);
          setDraftFetchError(draft.error || `Request failed (${draft.status ?? 'unknown'})`);
        } else {
          let schemaObj = draft?.schema;
          if (typeof schemaObj === 'string') schemaObj = JSON.parse(schemaObj);
          if (schemaObj?.placeholders) {
            setHasExistingDraft(true);
            Object.entries(schemaObj.placeholders).forEach(([key, val]) => {
              existingSchema[key] = val;
            });
          }
          // Restore a previously-uploaded cover image (e.g. the contributor
          // is resubmitting after a rejection) so they don't have to
          // re-upload it from scratch.
          if (schemaObj?.previewImage?.url) {
            setManualPreviewUrl(schemaObj.previewImage.url);
            setManualPreviewLocalUrl(schemaObj.previewImage.url);
          }

          // Restore title/tags — these are real columns on the row, so
          // fetchSchemaDraft may return them either at the top level of
          // `draft` (if the backend selects the whole row) or nested in
          // schemaObj (if it only round-trips through the jsonb blob).
          // Check both so this works either way your API is wired.
          const existingTitle = draft?.title ?? schemaObj?.title;
          if (existingTitle) setTemplateTitle(existingTitle);

          const existingTags = draft?.tags ?? schemaObj?.tags;
          if (existingTags) {
            const tagsArray = Array.isArray(existingTags)
              ? existingTags
              : String(existingTags).split(',').map((t) => t.trim()).filter(Boolean);
            setTemplateTags(tagsArray);
          }
        }
      } catch (e) {
        // Network-level failure (timeout, offline, aborted) — genuinely
        // couldn't reach the server, distinct from "no draft exists".
        console.error('fetchSchemaDraft threw:', e);
        setDraftFetchError(e.message || 'Could not reach the server.');
      }
      if (cancelled) return;

      try {
        const data = await apiDetectPlaceholders(task.fileId);
        if (cancelled) return;

        if (!data || data.success === false) {
          setDetectError(data?.error || 'Could not detect placeholders for this template.');
          setIsDetecting(false);
          return;
        }

        const rawPlaceholders = data.placeholders || [];
        const mappings = data.placeholderMappings || {};

        // Order by reading order (primary field -> its secondary field,
        // row by row, slide by slide) — see sortPlaceholdersByReadingOrder
        // above. Operates on mapping.content now, not the ph_N id itself.
        const placeholders = sortPlaceholdersByReadingOrder(rawPlaceholders, mappings);

        setDetectedPlaceholders(placeholders);
        setPlaceholderMappings(mappings);

        const initialDraft = {};
        const initialSampleText = {}; // ph -> real placeholder content (Lorem fallback only if empty)
        placeholders.forEach((ph) => {
          // ph is now a stable "ph_N" id assigned by walk order in
          // detect_placeholders.py — it is ALREADY collision-proof, so it
          // can be used directly as the schema key. No more normalizeKey()
          // derived from placeholder text (that's what used to risk two
          // different placeholders with similar text colliding into one
          // schema entry).
          const existing = existingSchema[ph] || {};
          const content = mappings[ph]?.content || '';

          // Compute this placeholder's own size range by actually measuring
          // its REAL content against its real box (width AND height) —
          // rather than guessing from box height alone, and rather than a
          // synthetic label. Default lands on the largest size proven to
          // fit, since that reads best in the initial preview.
          const sizeOptions = getSizeOptionsForPlaceholder({
            mapping: mappings[ph],
            text: pickDefaultFitText(mappings[ph], content),
            fontFamily: existing.font_family || FONT_FAMILIES[0],
            isBold: existing.is_bold ?? false,
            isItalic: existing.is_italic ?? false,
          });

          initialDraft[ph] = {
            color: existing.color || '#1e293b',
            is_bold: existing.is_bold ?? false,
            is_italic: existing.is_italic ?? false,
            is_underline: existing.is_underline ?? false,
            tested_styles: {
              bold: existing.tested_styles?.bold ?? false,
              italic: existing.tested_styles?.italic ?? false,
              underline: existing.tested_styles?.underline ?? false,
            },
            // No default font family — leave unselected until the reviewer
            // clicks one, unless a draft was already saved with a choice.
            font_family: existing.font_family || null,
            tested_fonts: existing.tested_fonts || [],
            // No default size either — same reasoning. Only keep a
            // previously saved size if it's still within this
            // placeholder's valid range; otherwise leave it unselected
            // rather than silently picking the largest fitting size.
            recommended_font_size: sizeOptions.includes(existing.recommended_font_size)
              ? existing.recommended_font_size
              : null,
            tested_sizes: (existing.tested_sizes || []).filter((s) => sizeOptions.includes(s)),
            char_limit: existing.char_limit ?? null,
            is_multiline: existing.is_multiline ?? false,
            role: existing.role || 'default',
          };

          // Seed the live-preview sample text with the REAL authored
          // placeholder content — this is the actual sentence the
          // contributor wrapped in {{ }}, returned as mapping.content by
          // detect_placeholders.py. Falls back to a generic Lorem Ipsum
          // rule only if content is somehow empty. Testing/QA only —
          // never persisted (see handleSave, which reads schemaDraft, not
          // sampleTextByPh).
          initialSampleText[ph] = getFallbackSampleText(content);
        });
        setSchemaDraft(initialDraft);
        setSampleTextByPh(initialSampleText);
        setIsDetecting(false);

        // Fire-and-forget base preview (blank placeholders baked in), same
        // as TemplatePreviewModal — gives the reviewer a real render to
        // eyedropper against instead of the raw thumbnail.
        if (placeholders.length > 0) {
          const emptyReplacements = {};
          placeholders.forEach((ph) => { emptyReplacements[ph] = ' '; });

          setIsBasePreviewLoading(true);
          generateTaskPreview(task.fileId, emptyReplacements)
            .then((baseData) => {
              if (cancelled || !baseData?.previewUrl) return;
              const sep = baseData.previewUrl.includes('?') ? '&' : '?';
              setBasePreviewUrl(`${baseData.previewUrl}${sep}t=${Date.now()}`);
            })
            .catch((err) => { if (!cancelled) console.error('Failed to generate base preview:', err); })
            .finally(() => { if (!cancelled) setIsBasePreviewLoading(false); });
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Detection error:', err);
          setDetectError('Could not detect placeholders for this template.');
          setIsDetecting(false);
        }
      }
    };

    detectPlaceholders();
    return () => { cancelled = true; };
  }, [task?.fileId]);

  const updateField = useCallback((ph, field, value) => {
    setSchemaDraft((prev) => ({ ...prev, [ph]: { ...prev[ph], [field]: value } }));
  }, []);

  const setPreviewFontSize = useCallback((ph, size) => {
    updateField(ph, 'recommended_font_size', size);
  }, [updateField]);

  const toggleTestedSize = useCallback((ph, size, checked) => {
    setSchemaDraft((prev) => {
      const current = prev[ph]?.tested_sizes || [];
      const next = checked ? [...new Set([...current, size])].sort((a, b) => a - b) : current.filter((s) => s !== size);
      return { ...prev, [ph]: { ...prev[ph], tested_sizes: next } };
    });
  }, []);

  const toggleTestedFont = useCallback((ph, font, checked) => {
    setSchemaDraft((prev) => {
      const current = prev[ph]?.tested_fonts || [];
      const next = checked ? [...new Set([...current, font])] : current.filter((f) => f !== font);
      return { ...prev, [ph]: { ...prev[ph], tested_fonts: next } };
    });
  }, []);

  const toggleTestedStyle = useCallback((ph, styleKey, checked) => {
    setSchemaDraft((prev) => ({
      ...prev,
      [ph]: {
        ...prev[ph],
        tested_styles: { ...(prev[ph]?.tested_styles || {}), [styleKey]: checked },
      },
    }));
  }, []);

  const updateSampleText = useCallback((ph, value) => {
    setSampleTextByPh((prev) => ({ ...prev, [ph]: value }));
  }, []);

  const ALLOWED_PREVIEW_TYPES = ['image/png', 'image/jpeg'];
  const MAX_PREVIEW_BYTES = 8 * 1024 * 1024; // 8MB, mirrors the backend limit

  const handleManualPreviewSelect = useCallback((file) => {
    setPreviewUploadError('');
    if (!file) return;

    if (!ALLOWED_PREVIEW_TYPES.includes(file.type)) {
      setPreviewUploadError('Please choose a PNG or JPEG image.');
      return;
    }
    if (file.size > MAX_PREVIEW_BYTES) {
      setPreviewUploadError('Image is too large — 8MB max.');
      return;
    }

    // Just stage it — show the picked file immediately via a local object
    // URL (revoking any previous one so we don't leak blob URLs across
    // re-selections), but don't upload yet. A previously-uploaded URL from
    // an earlier save is no longer valid once a new file is picked.
    setManualPreviewLocalUrl((prevUrl) => {
      if (prevUrl && prevUrl.startsWith('blob:')) URL.revokeObjectURL(prevUrl);
      return URL.createObjectURL(file);
    });
    setManualPreviewFile(file);
    setManualPreviewUrl(null);
  }, []);

  // Revoke the local object URL on unmount so we don't leak it.
  useEffect(() => {
    return () => {
      if (manualPreviewLocalUrl && manualPreviewLocalUrl.startsWith('blob:')) {
        URL.revokeObjectURL(manualPreviewLocalUrl);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Tags: add/remove ──────────────────────────────────────────────────
  // Tags are collected as a simple string array in UI state. Enter or a
  // trailing comma commits the current input as a tag chip; duplicates are
  // silently ignored rather than erroring, since a QA reviewer retyping a
  // tag they already added shouldn't be treated as a mistake.
  const addTag = useCallback(() => {
    const trimmed = tagInputValue.trim();
    if (!trimmed) return;
    setTemplateTags((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setTagInputValue('');
  }, [tagInputValue]);

  const removeTag = useCallback((tag) => {
    setTemplateTags((prev) => prev.filter((t) => t !== tag));
  }, []);

  // ── Canvas-based pixel sampling ──────────────────────────────────────────
  const ensureCanvas = useCallback(async (src) => {
    if (canvasCacheRef.current[src]) return canvasCacheRef.current[src];

    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = src;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    canvasCacheRef.current[src] = canvas;
    return canvas;
  }, []);

  const handleSlideClick = useCallback(async (e) => {
    if (!activeColorPickPh) return;
    setPickError('');

    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = (e.clientX - rect.left) / rect.width;
    const yRatio = (e.clientY - rect.top) / rect.height;
    const src = basePreviewUrl;
    if (!src) {
      setPickError('Preview image isn\u2019t ready yet — try again in a moment.');
      setActiveColorPickPh(null);
      return;
    }

    try {
      const canvas = await ensureCanvas(src);
      const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(xRatio * canvas.width)));
      const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(yRatio * canvas.height)));
      const [r, g, b] = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
      updateField(activeColorPickPh, 'color', rgbToHex(r, g, b));
    } catch (err) {
      console.error('Color sample failed:', err);
      setPickError('Could not read that pixel — the image may be blocked by CORS. Try "Native eyedropper" instead.');
    } finally {
      setActiveColorPickPh(null);
    }
  }, [activeColorPickPh, basePreviewUrl, ensureCanvas, updateField]);

  // ── Native EyeDropper API (Chrome/Edge only) ─────────────────────────────
  const useNativeEyedropper = useCallback(async (ph) => {
    if (typeof window === 'undefined' || !window.EyeDropper) {
      setPickError('Native eyedropper isn\u2019t supported in this browser. Use "Pick from slide" instead.');
      return;
    }
    try {
      const result = await new window.EyeDropper().open();
      updateField(ph, 'color', result.sRGBHex);
      setPickError('');
    } catch {
      // user cancelled — no-op
    }
  }, [updateField]);

  // ── Save ──────────────────────────────────────────────────────────────────
  // submitForReview=false is now used ONLY by the "Review" button, which
  // saves the draft and opens the draftReview summary overlay.
  // submitForReview=true is used ONLY from inside that overlay's "Continue
  // & submit metadata" button — that's the single, final submit action.
  const handleSave = async (submitForReview = false) => {
    // A preview image is required (contributor mode only — reviewMode has
    // nothing to upload, it's just checking what's already there). Either
    // a file is staged and ready to upload, or one was already uploaded on
    // a previous save (e.g. draft saved, now clicking Submit for approval).
    if (!reviewMode && !manualPreviewFile && !manualPreviewUrl) {
      setSaveMessage('Add a preview image before saving.');
      return;
    }
    // A title is required too — same reasoning, contributor-only.
    if (!reviewMode && !templateTitle.trim()) {
      setSaveMessage('Add a title before saving.');
      return;
    }

    setIsSaving(true);
    setSaveMessage('');
    try {
      // Upload now, at save time — not when the file was picked. If a
      // previous save already uploaded this exact file, manualPreviewFile
      // has been cleared and manualPreviewUrl is reused as-is, so clicking
      // Submit right after Review doesn't re-upload.
      let uploadedPreviewUrl = manualPreviewUrl;
      if (!reviewMode && manualPreviewFile) {
        setIsUploadingPreview(true);
        setPreviewUploadError('');
        try {
          const uploadResult = await uploadPreviewImage(task.fileId, manualPreviewFile);
          if (!uploadResult.success) {
            setPreviewUploadError(uploadResult.error || 'Upload failed. Try again.');
            setSaveMessage('Could not upload the preview image — try again.');
            return;
          }
          uploadedPreviewUrl = uploadResult.url;
          setManualPreviewUrl(uploadResult.url);
          setManualPreviewFile(null);
        } catch (uploadErr) {
          setPreviewUploadError('Upload failed: ' + uploadErr.message);
          setSaveMessage('Could not upload the preview image — try again.');
          return;
        } finally {
          setIsUploadingPreview(false);
        }
      }

      const payload = {
        placeholders: schemaDraft,
        previewImage: {
          source: 'manual',
          url: reviewMode ? null : uploadedPreviewUrl,
        },
        // Top-level fields — these map to the `title` / `tags` COLUMNS on
        // the destination row (not the `schema` jsonb blob), same pattern
        // as previewImage.url mapping to `preview_image`. Whatever
        // onSaveSchema does with this payload should write payload.title
        // and payload.tags straight to those columns. `tags` is sent as an
        // array; join it into a comma-separated string at the call site if
        // your `tags` column is plain text rather than an array/jsonb.
        title: reviewMode ? null : templateTitle.trim(),
        tags: reviewMode ? null : templateTags,
      };
      if (onSaveSchema) {
        await onSaveSchema(task, payload, submitForReview);
      } else {
        console.warn('TemplateSchemaEditorModal: no onSaveSchema handler provided. Draft below was not persisted.', payload);
      }
      setSaveMessage(submitForReview ? 'Submitted for admin approval.' : 'Schema draft saved.');
      if (submitForReview) {
        setDraftReview(null);
        // Submission is terminal for this task's flow — clear the
        // remembered step so a later re-open (e.g. resubmission after a
        // rejection) starts fresh instead of jumping straight to a stale
        // mid-review screen.
        clearStoredStep(task?.fileId);
      } else {
        setDraftReview({ ...schemaDraft }); // show the complete metadata on screen before it goes to approval
      }
    } catch (err) {
      setSaveMessage('Failed to save: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // ── Admin QA mode: approve/reject ────────────────────────────────────────
  const handleApprove = async () => {
    if (!onApprove) return;
    setReviewActing('approve');
    setReviewMessage('');
    try {
      await onApprove(task);
      clearStoredStep(task?.fileId);
    } catch (err) {
      setReviewMessage('Failed to approve: ' + err.message);
      setReviewActing(null);
    }
  };

  const handleReject = async () => {
    if (!onReject || !rejectReason.trim()) return;
    setReviewActing('reject');
    setReviewMessage('');
    try {
      await onReject(task, rejectReason.trim());
      clearStoredStep(task?.fileId);
    } catch (err) {
      setReviewMessage('Failed to reject: ' + err.message);
      setReviewActing(null);
    }
  };

  // ── Close: clear the remembered step so a stale mid-flow screen never
  // lingers for a task the reviewer deliberately walked away from ────────
  const handleClose = useCallback(() => {
    clearStoredStep(task?.fileId);
    onClose?.();
  }, [task?.fileId, onClose]);

  // The metadata-editing canvas always shows the auto-generated slide
  // render — the manual cover image chosen in the earlier Preview Image
  // step is purely cosmetic (what the website's template gallery shows)
  // and is decoupled from color sampling / placeholder fitting, which
  // must stay grounded in the actual slide.
  const previewSrc = basePreviewUrl;
  const placeholderCount = detectedPlaceholders.length;

  // Ready to continue once an image is staged (freshly picked) or was
  // already uploaded on a previous visit to this task (draft restore), AND
  // a title has been entered — the actual upload itself doesn't happen
  // until Save/Submit.
  const previewContinueReady = (!!manualPreviewFile || !!manualPreviewUrl) && templateTitle.trim().length > 0;

  if (!mounted) return null;

  // ── Screen 1 (contributor only): choose the cover / preview image,
  // title, and tags ─────────────────────────────────────────────────────
  // This is the image, title, and tags shown on the website's template
  // gallery — what a user sees/clicks to open the fill-in-content flow.
  // It is deliberately its own screen, separate from the placeholder/
  // metadata editor below, since these describe the template as a whole
  // rather than any one placeholder.
  const previewStepContent = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white overflow-y-auto p-6"
    >
      <button
        onClick={handleClose}
        className="absolute top-5 left-5 z-20 flex items-center gap-1.5 pl-2.5 pr-4 py-2 bg-white border border-slate-200 text-slate-700 hover:border-indigo-400 rounded-full shadow-sm transition-all active:scale-95"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="text-sm font-semibold">Back</span>
      </button>

      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <h2 className="text-xl font-extrabold text-slate-900">Add a preview image</h2>
          <p className="text-sm text-slate-500 mt-2">
            This is the cover image for <span className="font-semibold text-slate-700">"{task?.fileName}"</span> —
            what people see and click on the website's template gallery. Required before you can save.
          </p>
        </div>

        <div className="space-y-3">
          <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 hover:border-indigo-400 transition-colors px-4 py-8 cursor-pointer bg-slate-50">
            <span className="text-sm font-semibold text-indigo-600">
              {manualPreviewLocalUrl ? 'Choose a different image' : 'Choose an image'}
            </span>
            <span className="text-xs text-slate-400">PNG or JPEG, up to 8MB</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(e) => handleManualPreviewSelect(e.target.files?.[0])}
              className="hidden"
            />
          </label>

          {previewUploadError && (
            <p className="flex items-start gap-1.5 text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
              {previewUploadError}
            </p>
          )}
          {manualPreviewLocalUrl && (
            <div className="rounded-xl overflow-hidden border border-slate-200 relative">
              <img src={manualPreviewLocalUrl} alt="Preview image" className="w-full object-contain" />
              <span className="absolute top-2 right-2 flex items-center gap-1 text-[11px] font-semibold text-white bg-slate-900/70 rounded-full px-2.5 py-1">
                {manualPreviewUrl ? (
                  <><Check className="w-3 h-3" /> Saved</>
                ) : (
                  'Uploads when you save'
                )}
              </span>
            </div>
          )}
        </div>

        {/* ── Title ──────────────────────────────────────────────────── */}
        <div className="mt-6">
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5 block">
            Template title
          </label>
          <input
            type="text"
            value={templateTitle}
            onChange={(e) => setTemplateTitle(e.target.value)}
            placeholder="e.g. Modern SaaS Pitch Deck"
            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        {/* ── Tags ───────────────────────────────────────────────────── */}
        <div className="mt-4">
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5 block">
            Tags
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={tagInputValue}
              onChange={(e) => setTagInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addTag();
                }
              }}
              placeholder="Type a tag, press Enter"
              className="flex-1 bg-white border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={addTag}
              className="px-3 py-2.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all"
            >
              Add
            </button>
          </div>
          {templateTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {templateTags.map((tag) => (
                <span
                  key={tag}
                  className="flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-medium"
                >
                  {tag}
                  <button type="button" onClick={() => removeTag(tag)} className="hover:text-indigo-900">
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!previewContinueReady}
          onClick={() => setStep('metadata')}
          className="w-full mt-6 flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all"
        >
          Continue
        </button>
      </div>
    </motion.div>
  );

  if (!reviewMode && step === 'preview') {
    return createPortal(previewStepContent, document.body);
  }

  // ── Screen 1 (admin only): review the contributor's uploaded cover,
  // title, and tags ─────────────────────────────────────────────────────
  // Read-only mirror of the contributor's own preview step. The image (if
  // any) is already sitting in manualPreviewLocalUrl, and title/tags in
  // templateTitle/templateTags — all restored by the same
  // fetchSchemaDraft() call in the detect effect above, no extra API call
  // needed here. isDetecting doubles as the loading flag since that effect
  // fetches the draft (and its previewImage/title/tags) before running
  // detection.
  const reviewPreviewStepContent = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white overflow-y-auto p-6"
    >
      <button
        onClick={handleClose}
        className="absolute top-5 left-5 z-20 flex items-center gap-1.5 pl-2.5 pr-4 py-2 bg-white border border-slate-200 text-slate-700 hover:border-indigo-400 rounded-full shadow-sm transition-all active:scale-95"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="text-sm font-semibold">Back</span>
      </button>

      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <h2 className="text-xl font-extrabold text-slate-900">Submitted preview image</h2>
          <p className="text-sm text-slate-500 mt-2">
            The cover image {task?.assignedTo ? <span className="font-semibold text-slate-700">{task.assignedTo}</span> : 'the contributor'} uploaded
            for <span className="font-semibold text-slate-700">"{task?.fileName}"</span>.
          </p>
        </div>

        {isDetecting ? (
          <div className="flex flex-col items-center justify-center py-14 opacity-70">
            <svg className="animate-spin h-6 w-6 text-indigo-500 mb-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <span className="text-xs text-slate-500">Loading submitted draft…</span>
          </div>
        ) : manualPreviewLocalUrl ? (
          <div className="rounded-xl overflow-hidden border border-slate-200">
            <img src={manualPreviewLocalUrl} alt="Submitted preview" className="w-full object-contain" />
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <AlertCircle className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-amber-800">
              {draftFetchError
                ? `Couldn't check for a submitted preview image (${draftFetchError}).`
                : 'No preview image was submitted for this template.'}
            </p>
          </div>
        )}

        {!isDetecting && templateTitle && (
          <div className="mt-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">Title</p>
            <p className="text-sm text-slate-800">{templateTitle}</p>
          </div>
        )}
        {!isDetecting && templateTags.length > 0 && (
          <div className="mt-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">Tags</p>
            <div className="flex flex-wrap gap-1.5">
              {templateTags.map((tag) => (
                <span key={tag} className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-xs font-medium">
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setStep('deckCheck')}
          className="w-full mt-6 flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all"
        >
          Continue
        </button>
      </div>
    </motion.div>
  );

  if (reviewMode && step === 'reviewPreview') {
    return createPortal(reviewPreviewStepContent, document.body);
  }

  // ── Screen 2 (both modes): check the live Google Slides deck ────────────
  // Sits between the cover-image step and the metadata editor. Lets whoever
  // is reviewing/editing pop the actual live deck open — the fastest way to
  // confirm the {{placeholder}} tokens in the real slide match what got
  // detected below, before spending time on colors/fonts/sample text.
  const driveId = extractDriveIdForEmbed(task?.fileId, task?.driveLink);
  const embedUrl = driveId
    ? `https://docs.google.com/presentation/d/${driveId}/embed?start=false&loop=false&delayms=3000`
    : null;

  const deckCheckContent = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white overflow-y-auto p-6"
    >
      <button
        onClick={() => setStep(reviewMode ? 'reviewPreview' : 'preview')}
        className="absolute top-5 left-5 z-20 flex items-center gap-1.5 pl-2.5 pr-4 py-2 bg-white border border-slate-200 text-slate-700 hover:border-indigo-400 rounded-full shadow-sm transition-all active:scale-95"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="text-sm font-semibold">Back</span>
      </button>

      <div className="w-full max-w-3xl">
        <div className="text-center mb-5">
          <h2 className="text-xl font-extrabold text-slate-900">Check the Google Slides deck</h2>
          <p className="text-sm text-slate-500 mt-2">
            Compare the live deck for <span className="font-semibold text-slate-700">"{task?.fileName}"</span> against
            the detected placeholders on the next screen — confirm the <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">{'{{tokens}}'}</code> in
            the slide look right before continuing.
          </p>
        </div>

        {embedUrl ? (
          <div className="rounded-xl overflow-hidden border border-slate-200 shadow-sm" style={{ aspectRatio: '16 / 9' }}>
            <iframe
              src={embedUrl}
              title="Google Slides deck"
              className="w-full h-full"
              frameBorder="0"
              allowFullScreen
            />
          </div>
        ) : (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <AlertCircle className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
            <p className="text-sm text-amber-800">Couldn't build an embed link for this deck — use the button below instead.</p>
          </div>
        )}

        {task?.driveLink && (
          <a
            href={task.driveLink}
            target="_blank"
            rel="noreferrer"
            className="mt-3 flex items-center justify-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline"
          >
            Open in Google Slides
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}

        <button
          type="button"
          onClick={() => setStep('metadata')}
          className="w-full mt-5 flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all"
        >
          Continue to metadata
        </button>
      </div>
    </motion.div>
  );

  if (step === 'deckCheck') {
    return createPortal(deckCheckContent, document.body);
  }

  const modalContent = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex bg-white overflow-hidden"
    >
      <div className="w-full h-full flex flex-col md:flex-row overflow-hidden">

        {/* ── LEFT: slide preview, click target for color sampling ───────── */}
        <div className="relative w-full md:flex-1 h-[42vh] md:h-full bg-slate-100 border-b md:border-b-0 md:border-r border-slate-200 flex flex-col items-center justify-center overflow-hidden">
          <button
            onClick={() => setStep(reviewMode ? 'deckCheck' : 'preview')}
            className="absolute top-5 left-5 z-20 flex items-center gap-1.5 pl-2.5 pr-4 py-2 bg-white/90 backdrop-blur border border-slate-200 text-slate-700 hover:border-indigo-400 rounded-full shadow-sm transition-all active:scale-95"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm font-semibold">Back</span>
          </button>

          {!isDetecting && (
            <div className="absolute top-5 right-5 z-20 hidden sm:flex items-center gap-1.5 px-3 py-2 bg-white/90 backdrop-blur border border-slate-200 text-slate-500 text-xs font-semibold rounded-full shadow-sm">
              {placeholderCount} placeholder{placeholderCount === 1 ? '' : 's'} detected
            </div>
          )}

          {activeColorPickPh && (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3.5 py-2.5 bg-indigo-600 text-white text-xs font-semibold rounded-full shadow-lg animate-pulse max-w-[92%]">
              <Pipette className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">Click the slide to sample a color for "{formatPlaceholderLabel(placeholderMappings[activeColorPickPh]?.content)}"</span>
            </div>
          )}

          <div className="relative w-full flex-1 flex items-center justify-center p-6 md:p-10 min-h-0">
            <div
              className="slide-canvas relative w-full rounded-xl overflow-hidden border border-slate-200 shadow-xl bg-white"
              style={{ aspectRatio: '16/9', maxHeight: '100%', maxWidth: '100%', cursor: activeColorPickPh ? 'crosshair' : 'default' }}
              onClick={handleSlideClick}
            >
              {previewSrc && (
                <Image
                  src={previewSrc}
                  alt="Slide preview"
                  fill
                  unoptimized
                  className={`object-contain transition-opacity duration-300 ${isBasePreviewLoading ? 'opacity-40 blur-sm' : 'opacity-100'}`}
                />
              )}

              {isBasePreviewLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#030712]/40 z-10 backdrop-blur-[2px]">
                  <span className="text-white text-xs font-semibold tracking-wide bg-black/30 px-3 py-1 rounded-full border border-white/10">
                    Preparing live canvas…
                  </span>
                </div>
              )}

              {/* Placeholder position outlines so the reviewer can see where
                  each field maps on the slide while testing. Shows the typed
                  sample text (if any) so fit can be judged live, falling
                  back to the formatted placeholder label. Font size uses
                  cqw against `.slide-canvas`'s inline-size containment, so
                  it scales consistently at any window size. */}
              <div className="absolute inset-0 pointer-events-none">
                {detectedPlaceholders.map((ph) => {
                  const mapping = placeholderMappings[ph];
                  if (!mapping) return null;
                  const meta = schemaDraft[ph] || {};
                  const label = formatPlaceholderLabel(mapping.content);
                  const displayText = sampleTextByPh[ph]?.trim() ? sampleTextByPh[ph] : label;
                  const fallbackSize = computeFitSize({
                    text: displayText,
                    mapping,
                    fontFamily: meta.font_family,
                    isBold: meta.is_bold,
                    isItalic: meta.is_italic,
                  });
                  return (
                    <div
                      key={ph}
                      style={{
                        position: 'absolute',
                        left: `${mapping.left}%`,
                        top: `${mapping.top}%`,
                        width: `${mapping.width}%`,
                        minHeight: `${mapping.height || 6}%`,
                        border: '1px dashed rgba(99,102,241,0.5)',
                        fontSize: `${(meta.recommended_font_size || fallbackSize) / 7.2}cqw`,
                        fontWeight: meta.is_bold ? 700 : 400,
                        fontStyle: meta.is_italic ? 'italic' : 'normal',
                        textDecoration: meta.is_underline ? 'underline' : 'none',
                        fontFamily: meta.font_family || FONT_FAMILIES[0],
                        color: meta.color || '#1e293b',
                        padding: '2px 4px',
                        overflow: 'hidden',
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'break-word',
                        wordBreak: 'break-word',
                        lineHeight: 1.15,
                      }}
                    >
                      {displayText}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT: per-placeholder QA controls ───────────────────────── */}
        <div className="w-full md:w-[440px] lg:w-[480px] xl:w-[520px] md:flex-shrink-0 h-full flex flex-col bg-white min-h-0">

          {/* Sticky header */}
          <div className="flex-shrink-0 px-6 md:px-8 pt-6 md:pt-8 pb-5 border-b border-slate-100 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xl font-extrabold text-slate-900 truncate">{task?.fileName}</h2>
              <p className="text-xs text-slate-500 mt-1">
                {reviewMode
                  ? `Checking submitted metadata${task?.assignedTo ? ` from ${task.assignedTo}` : ''}`
                  : 'Reviewer mode — build the schema for this template'}
              </p>
            </div>
            <button
              onClick={handleClose}
              aria-label="Close"
              className="flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Scrollable body */}
          <div className="modal-sidebar flex-1 min-h-0 overflow-y-auto px-6 md:px-8 py-6">
            {reviewMode && draftFetchError && (
              <p className="mb-4 flex items-start gap-1.5 text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                Couldn't check for a submitted schema ({draftFetchError}) — what's shown below may not be what the contributor submitted. Retry, or check the backend logs.
              </p>
            )}

            {reviewMode && !isDetecting && !hasExistingDraft && !draftFetchError && !detectError && (
              <p className="mb-4 flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                No metadata schema was submitted for this template — the fields below are blank defaults, not the contributor's work.
              </p>
            )}

            {detectError && (
              <p className="mb-4 flex items-start gap-1.5 text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                {detectError}
              </p>
            )}
            {pickError && (
              <p className="mb-4 flex items-start gap-1.5 text-xs text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                {pickError}
              </p>
            )}

            {isDetecting ? (
              <div className="flex flex-col items-center justify-center py-16 opacity-70">
                <svg className="animate-spin h-6 w-6 text-indigo-500 mb-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                <span className="text-xs text-slate-500">Scanning template for placeholders...</span>
              </div>
            ) : detectedPlaceholders.length === 0 ? (
              <div className="text-sm text-slate-400 py-4 text-center">No placeholders detected in this template.</div>
            ) : (
              <div className="space-y-5">
                {detectedPlaceholders.map((ph) => {
                  const meta = schemaDraft[ph] || {};
                  const label = formatPlaceholderLabel(placeholderMappings[ph]?.content);
                  const sampleText = sampleTextByPh[ph] || '';
                  const charCount = sampleText.length;
                  const wordCount = sampleText.trim() ? sampleText.trim().split(/\s+/).length : 0;
                  const overLimit = meta.char_limit != null && charCount > meta.char_limit;

                  // Per-placeholder size chips, derived from measuring the
                  // current sample text (or the label, if nothing's typed
                  // yet) against this placeholder's real box — capped at
                  // MAX_FONT_SIZE (20pt). Recomputes live as the reviewer
                  // types sample text or changes font/style, so the chips
                  // always reflect what actually fits right now.
                  const sizeOptions = getFontSizePreset(meta.role);

                  const STYLE_OPTIONS = [
                    { key: 'bold', label: 'Bold', field: 'is_bold', Icon: Bold },
                    { key: 'italic', label: 'Italic', field: 'is_italic', Icon: Italic },
                    { key: 'underline', label: 'Underline', field: 'is_underline', Icon: Underline },
                  ];

                  return (
                    <div key={ph} className="rounded-2xl border border-slate-200 p-4 md:p-5 space-y-5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-800">{label}</span>
                        <span className="text-[10px] font-mono text-slate-400 truncate max-w-[45%]" title={ph}>{ph}</span>
                      </div>

                      {/* ── Color: eyedropper controls ─────────────────────── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">Color</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="w-8 h-8 rounded-lg border border-slate-300 flex-shrink-0"
                            style={{ background: meta.color }}
                            title={meta.color}
                          />
                          <input
                            value={meta.color || ''}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (/^#[0-9a-fA-F]{0,6}$/.test(v)) updateField(ph, 'color', v);
                            }}
                            maxLength={7}
                            className="w-24 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                          <button
                            type="button"
                            onClick={() => setActiveColorPickPh(activeColorPickPh === ph ? null : ph)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                              activeColorPickPh === ph ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <Pipette className="w-3.5 h-3.5" />
                            Pick from slide
                          </button>
                          <button
                            type="button"
                            onClick={() => useNativeEyedropper(ph)}
                            title="Uses the browser's native eyedropper (Chrome/Edge only) — can sample anywhere on screen, not just the slide"
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all"
                          >
                            Native
                          </button>
                        </div>
                      </div>

                      {/* ── Style: click chip to toggle on/off, check once it fits ──
                          Same pattern as font family/size below — clicking
                          the chip is what enables it (no style is on by
                          default), and the "Tested" sub-checkbox only
                          appears once that chip is active. ─────────────── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Style — click to toggle, check once it fits
                        </p>
                        <div className="grid grid-cols-2 gap-4 justify-items-start">
                        {STYLE_OPTIONS.map(({ key, label: styleLabel, field, Icon }) => {
                          const enabled = !!meta[field];
const isSelected = activeStyleChip[ph] === key;
                          const tested = !!meta.tested_styles?.[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                updateField(ph, field, !enabled);

                                setActiveStyleChip(prev => ({
                                  ...prev,
                                  [ph]: key,
                                }));
                              }}
                              className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-xs transition-all min-w-0 w-[85%] ${
                                isSelected ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {enabled && (
                                  <input
                                    type="checkbox"
                                    checked={tested}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => toggleTestedStyle(ph, key, e.target.checked)}
                                    className="w-3 h-3 accent-emerald-500 flex-shrink-0"
                                  />
                                )}
                                <Icon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span className="truncate">{styleLabel}</span>
                              </span>
                              {tested && <Check className="w-3 h-3 text-emerald-500 flex-shrink-0" />}
                            </button>
                          );
                        })}
                        </div>
                      </div>

                      {/* ── Font family: click chip to preview, check box to mark pass ── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Font family — click to preview, check once it fits
                        </p>
                        <div className="grid grid-cols-2 gap-4 justify-items-start">
                          {FONT_FAMILIES.map((font) => {
                          const tested = (meta.tested_fonts || []).includes(font);
                          const isPreviewing = meta.font_family === font;
                          return (
                            <button
                              key={font}
                              type="button"
                              onClick={() => updateField(ph, 'font_family', font)}
                              style={{ fontFamily: font }}
                              className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-xs transition-all min-w-0 w-[85%] ${
                                isPreviewing ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {isPreviewing && (
                                  <input
                                    type="checkbox"
                                    checked={tested}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => toggleTestedFont(ph, font, e.target.checked)}
                                    className="w-3 h-3 accent-emerald-500 flex-shrink-0"
                                  />
                                )}
                                <span className="truncate">{font}</span>
                              </span>
                              {tested && <Check className="w-3 h-3 text-emerald-500 flex-shrink-0" />}
                            </button>
                          );
                        })}
                        </div>
                        {meta.tested_fonts?.length > 0 && (
                          <p className="mt-1.5 text-[10px] text-emerald-600">
                            Passing fonts: {meta.tested_fonts.join(', ')}
                          </p>
                        )}
                      </div>

                      {/* ── Placeholder Type ───────────────────────────── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Placeholder Type
                        </p>
                        <select
                          value={meta.role || 'default'}
                          onChange={(e) => updateField(ph, 'role', e.target.value)}
                          className="w-full bg-white border border-slate-200 rounded-lg px-2 py-2 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
                        >
                          <option value="title">Title</option>
                          <option value="subtitle">Subtitle</option>
                          <option value="description">Description</option>
                          <option value="bullet">Bullet</option>
                          <option value="caption">Caption</option>
                          <option value="label">Label</option>
                          <option value="default">Default</option>
                        </select>
                      </div>

                      {/* ── Font size: chips are computed per-placeholder from
                          its box size (getSizeOptionsForBox), capped at
                          MAX_FONT_SIZE. Click a chip to preview, check its
                          box once it visually fits. ──────────────────────── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Font size — click to preview, check once it fits (max {MAX_FONT_SIZE}pt)
                        </p>
                        <div className="grid grid-cols-2 gap-4 justify-items-start">
                          {sizeOptions.map((size) => {
                          const tested = (meta.tested_sizes || []).includes(size);
                          const isPreviewing = Number(meta.recommended_font_size) === size;
                          return (
                            <button
                              key={size}
                              type="button"
                              onClick={() => setPreviewFontSize(ph, size)}
                              className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border text-xs transition-all min-w-0 w-[85%] ${
                                isPreviewing ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:border-slate-300'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {isPreviewing && (
                                  <input
                                    type="checkbox"
                                    checked={tested}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => toggleTestedSize(ph, size, e.target.checked)}
                                    className="w-3 h-3 accent-emerald-500 flex-shrink-0"
                                  />
                                )}
                                <span className="truncate">{size}pt</span>
                              </span>
                              {tested && <Check className="w-3 h-3 text-emerald-500 flex-shrink-0" />}
                            </button>
                          );
                        })}
                        </div>
                        {meta.tested_sizes?.length > 0 && (
                          <p className="mt-1.5 text-[10px] text-emerald-600">
                            Passing range: {Math.min(...meta.tested_sizes)}–{Math.max(...meta.tested_sizes)}pt
                          </p>
                        )}
                      </div>

                      {/* ── Sample text tester: type real content, see it live on the slide, and see how much fits ── */}
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                          Sample text — preview fit on the slide
                        </p>
                        <textarea
                          value={sampleText}
                          onChange={(e) => updateSampleText(ph, e.target.value)}
                          placeholder="Type sample content here to see how it renders on the slide..."
                          rows={3}
                          className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500 resize-none"
                        />
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                          <span className="text-slate-400">{charCount} characters</span>
                          <span className="text-slate-400">{wordCount} words</span>
                          {meta.char_limit != null && (
                            <span className={overLimit ? 'text-red-500 font-semibold' : 'text-emerald-600 font-semibold'}>
                              {overLimit ? `Over limit by ${charCount - meta.char_limit}` : 'Within limit'}
                            </span>
                          )}
                          {sampleText && (
                            <button
                              type="button"
                              onClick={() => updateSampleText(ph, '')}
                              className="text-slate-400 hover:text-slate-600 underline"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      {/* ── Char limit + multiline ─────────────────────────── */}
                      <div className="flex items-center gap-3">
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">Char limit</p>
                          <input
                            type="number"
                            value={meta.char_limit ?? ''}
                            onChange={(e) => updateField(ph, 'char_limit', e.target.value ? Number(e.target.value) : null)}
                            className="w-20 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </div>
                        <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer mt-4">
                          <input
                            type="checkbox"
                            checked={!!meta.is_multiline}
                            onChange={(e) => updateField(ph, 'is_multiline', e.target.checked)}
                            className="w-3.5 h-3.5 accent-indigo-500 rounded"
                          />
                          Multiline
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sticky footer — always reachable, no scrolling required.
              Contributor mode now shows ONLY "Review" — that saves the
              draft and opens the read-only summary overlay below, which is
              the single path to actually submitting for approval. */}
          <div className="flex-shrink-0 px-6 md:px-8 py-4 border-t border-slate-200 bg-white space-y-2">
            {reviewMode ? (
              <>
                {reviewMessage && <p className="text-xs text-rose-500">{reviewMessage}</p>}

                {rejectOpen && (
                  <div className="pb-1">
                    <p className="text-xs text-slate-500 mb-2">
                      Reason for rejection — this is sent to the contributor.
                    </p>
                    <div className="flex gap-2 flex-wrap">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleReject()}
                        maxLength={500}
                        placeholder="Chevron spacing is inconsistent on slide 2"
                        autoFocus
                        className="flex-1 min-w-[220px] bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 outline-none focus:ring-1 focus:ring-rose-400"
                      />
                      <button
                        type="button"
                        onClick={() => { setRejectOpen(false); setRejectReason(''); }}
                        className="px-3 py-2 rounded-lg text-sm border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex gap-3">
                  <button
                    disabled={!!reviewActing || isDetecting}
                    onClick={() => (rejectOpen ? handleReject() : setRejectOpen(true))}
                    className="flex-1 flex items-center justify-center gap-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-4 py-3 rounded-xl font-semibold text-sm transition-all disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                    {rejectOpen
                      ? (reviewActing === 'reject' ? 'Sending...' : 'Send rejection')
                      : 'Reject'}
                  </button>
                  <button
                    disabled={!!reviewActing || isDetecting || rejectOpen}
                    onClick={handleApprove}
                    className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    {reviewActing === 'approve' ? 'Approving...' : 'Approve'}
                  </button>
                </div>
              </>
            ) : (
              <>
                {saveMessage && <p className="text-xs text-slate-500">{saveMessage}</p>}
                <div className="flex gap-3">
                  <button
                    disabled={isSaving || isDetecting}
                    onClick={() => handleSave(false)}
                    className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    {isSaving ? 'Saving...' : 'Review'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── Draft review overlay: shows the complete saved metadata once,
          before the reviewer sends it on for approval. This is now the
          ONLY place a schema can actually be submitted from — exactly two
          options: go back and keep editing, or continue and submit. ─────── */}
      {draftReview && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 md:p-10"
        >
          <div className="w-full max-w-2xl max-h-full bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200">
              <h3 className="text-lg font-extrabold text-slate-900">Review schema before approval</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Draft saved for "{task?.fileName}". Double-check every field below before sending it on.
              </p>
            </div>

            <div className="modal-sidebar flex-grow overflow-y-auto px-6 py-5 space-y-4">
              {(templateTitle || templateTags.length > 0) && (
                <div className="rounded-xl border border-slate-200 p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">Title</p>
                  <p className="text-sm font-semibold text-slate-800">{templateTitle || 'Not set'}</p>
                  {templateTags.length > 0 && (
                    <>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mt-3 mb-1">Tags</p>
                      <div className="flex flex-wrap gap-1.5">
                        {templateTags.map((tag) => (
                          <span key={tag} className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium">
                            {tag}
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
              {Object.entries(draftReview).map(([ph, meta]) => {
                const styles = [meta.is_bold && 'Bold', meta.is_italic && 'Italic', meta.is_underline && 'Underline'].filter(Boolean);
                const testedStyles = Object.entries(meta.tested_styles || {}).filter(([, v]) => v).map(([k]) => k);
                return (
                  <div key={ph} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-semibold text-slate-800">{formatPlaceholderLabel(placeholderMappings[ph]?.content)}</span>
                      <span className="text-[10px] font-mono text-slate-400">{ph}</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5 col-span-2">
                        <dt className="text-slate-400">Color:</dt>
                        <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block" style={{ background: meta.color }} />
                        <dd className="font-mono">{meta.color}</dd>
                      </div>
                      <div><dt className="text-slate-400 inline">Font:</dt> <dd className="inline">{meta.font_family || 'Not set'}</dd></div>
                      <div><dt className="text-slate-400 inline">Size:</dt> <dd className="inline">{meta.recommended_font_size != null ? `${meta.recommended_font_size}pt` : 'Not set'}</dd></div>
                      <div className="col-span-2"><dt className="text-slate-400 inline">Style:</dt> <dd className="inline">{styles.length ? styles.join(', ') : 'None'}</dd></div>
                      <div className="col-span-2"><dt className="text-slate-400 inline">Tested sizes:</dt> <dd className="inline">{meta.tested_sizes?.length ? `${meta.tested_sizes.join(', ')}pt` : 'None tested'}</dd></div>
                      <div className="col-span-2"><dt className="text-slate-400 inline">Tested fonts:</dt> <dd className="inline">{meta.tested_fonts?.length ? meta.tested_fonts.join(', ') : 'None tested'}</dd></div>
                      <div className="col-span-2"><dt className="text-slate-400 inline">Tested styles:</dt> <dd className="inline">{testedStyles.length ? testedStyles.join(', ') : 'None tested'}</dd></div>
                      <div><dt className="text-slate-400 inline">Char limit:</dt> <dd className="inline">{meta.char_limit ?? 'None'}</dd></div>
                      <div><dt className="text-slate-400 inline">Multiline:</dt> <dd className="inline">{meta.is_multiline ? 'Yes' : 'No'}</dd></div>
                    </dl>
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-5 border-t border-slate-200 flex gap-3">
              <button
                type="button"
                onClick={() => setDraftReview(null)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-3 rounded-xl font-semibold text-sm transition-all"
              >
                Back to edit
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSave(true)}
                className="flex-1 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-400 hover:to-purple-500 text-white px-4 py-3 rounded-xl font-semibold text-sm transition-all disabled:opacity-50"
              >
                {isSaving ? 'Submitting...' : 'Continue & submit metadata'}
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );

  return createPortal(modalContent, document.body);
}