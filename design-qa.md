# Design QA — Comment Accent, Option 3

## Evidence

- Source visual truth: `/Users/hongshen/.codex/generated_images/019fcc12-b026-7da1-8bfe-6c517d1b3b46/exec-75e095e8-656e-4c41-941a-aa8a71ba4723.png`
- Source pixels: `853 × 1844`; normalized with center crop/downsample to `390 × 844` at `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/source-option-3-normalized.png`
- Implementation screenshot: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/implementation-option-3-v3.png`
- Implementation pixels / CSS viewport: `390 × 844`, device scale factor `1`
- State: mobile extension overlay; saved blue element note with non-empty text comment; note preview open
- Full-view comparison: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/option-3-comparison-final.png`
- Focused note comparison: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/option-3-note-comparison-final.png`
- Browser verification: production extension build loaded by Playwright Chromium; the primary create-note, edit-comment, open-preview, recolor, reload, navigation, and delete interactions passed. Page runtime errors were asserted empty by the flow.

## Findings

No actionable P0, P1, or P2 differences remain for the selected comment-indicator concept.

- Fonts and typography: the implementation preserves the host page and existing LiberNote typography and copy. The design change introduces no type.
- Spacing and layout rhythm: the accent stays on the top border, scales to 13% of the selected box up to 48 px, and reserves up to 30 px before the right edge so it remains separate from the edit control.
- Colors and visual tokens: the accent uses the note's existing solid style token; the regular outline retains its quieter opacity.
- Image quality and asset fidelity: no raster, logo, illustration, or new icon asset is involved. The SVG line remains crisp at device scale factor 1.
- Copy and content: unchanged from the existing product and the selected reference state.
- Empty-comment state: automated assertions confirm that element notes and inline range notes do not contain `data-comment-accent` until their comment becomes non-empty.
- Intentional difference: the implementation retains the host article's original dark border visible beneath the overlay. The generated concept softened that border, but changing host-page presentation was outside the selected indicator-only scope.

## Comparison History

1. First comparison found a P2 fidelity issue: the accent was about half the selected visual's length and ended too close to the edit control. Fixed by changing the segment to a responsive 13% width with a 48 px cap and a responsive right inset. Post-fix evidence: `option-3-comparison-v2.png`.
2. Focused comparison found a P2 polish issue: centering a 3 px stroke at the SVG's top edge clipped half of its thickness. Fixed by moving the stroke center 1.5 px inward. Post-fix evidence: `option-3-note-comparison-final.png`.
3. Final full and focused comparisons show the selected placement, length, thickness, color hierarchy, and non-obstructing behavior without remaining P0/P1/P2 findings.

## Implementation Checklist

- [x] Remove the old rounded-square marker.
- [x] Render no secondary indicator for empty comments.
- [x] Render a responsive top-edge accent for non-empty comments.
- [x] Apply the same rule to element and inline range notes.
- [x] Verify production build, unit tests, browser flows, and final visual comparison.

## Follow-up Polish

No P3 follow-up is required for this scoped change.

final result: passed
