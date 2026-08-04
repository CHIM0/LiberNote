# Mobile note preview design QA

**Source visual truth**

- Selected option: `/Users/hongshen/.codex/generated_images/019fcc12-b026-7da1-8bfe-6c517d1b3b46/exec-8f7150d3-0460-4505-ac47-77672a046f0f.png`
- Original source pixels: 853 × 1844.
- Normalized source: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/selected-option-normalized.png`, 390 × 844.

**Rendered implementation**

- Screenshot: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/libernote-mobile-preview-v4.png`
- Browser: Playwright Chromium with the production extension build loaded.
- CSS viewport: 390 × 844; device scale factor: 1.
- Screenshot pixels: 390 × 844.
- State: blue element annotation on the “Dynamic lesson” card, note pin visible, read-only bottom preview open, four-color touch palette visible.
- Density normalization: the source was resized to the exact 390 × 844 implementation pixel dimensions before comparison.

**Comparison evidence**

- Full view: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/full-comparison-v4.png`
- Focused preview/palette region: `/Users/hongshen/.codex/visualizations/2026/08/04/019fcc12-b026-7da1-8bfe-6c517d1b3b46/focused-comparison-v4.png`
- The focused region was required because the close control, swatch, note copy, and edit footer were too small to judge reliably in the full view alone.

**Findings**

- No actionable P0, P1, or P2 differences remain.
- Fonts and typography: system sans-serif hierarchy, 16 px note content, and compact edit label match the source’s density and wrapping. The implementation edit label is marginally heavier; classified P3.
- Spacing and layout rhythm: the 220 px sheet height, reserved palette gutter, drag handle, header/content/footer spacing, radii, and outline/shadow hierarchy align with the selected option. The implementation reserves slightly more right-side space to prevent overlap with the existing palette; this is an intentional product constraint.
- Colors and visual tokens: the pin and swatch use the existing LiberNote blue token. The actual annotation fill is somewhat more saturated than the generated source; preserving the established four-color token is intentional and classified P3.
- Image quality and asset fidelity: the existing `note.png` and `edit.png` raster assets are reused at native-compatible sizes with no replacement SVG, emoji, or placeholder. They remain sharp at the captured density.
- Copy and content: “触屏笔记” and “编辑” match the source. The close control is visually an × and has the accessible name “关闭”.
- Affordance and accessibility: the visible pin is 30 px inside a 40 px touch target; this is intentionally larger than the source’s visual pin while retaining the same visual weight. Preview does not focus an editable control or open the keyboard.
- Aggregation entry: the latest implementation adds the explicitly requested list button above the draggable colors. Its rounded-square shape, list asset, and divider distinguish navigation from draggable circular swatches without colliding with the preview sheet.

**Comparison history**

1. Initial comparison (`full-comparison.png`): blocked by P2 state mismatch (the implementation annotated the page title instead of the source card) and a bottom sheet that was materially shorter than the source. Fixed by matching the annotated card/state and giving the preview the source-like 220 px minimum height.
2. Second comparison (`full-comparison-v2.png`): blocked by P2 close-control placement and edit-action treatment. The reset stylesheet overrode `margin-left:auto`, leaving close beside the swatch, and the edit action appeared as an inset bordered button instead of a footer. Fixed with a three-column header grid and a full-width divider/footer action.
3. Final comparison (`full-comparison-v3.png` and `focused-comparison-v3.png`): close control is at the top-right, footer matches the source hierarchy, and no P0/P1/P2 issues remain.
4. Aggregation-entry comparison (`full-comparison-v4.png` and `focused-comparison-v4.png`): the new list entry extends the palette upward without overlapping the note pin or preview; it is an intentional requirement added after the selected source visual. No new P0/P1/P2 issue was introduced.

**Primary interactions tested**

- Drag a color dot, preview only during drag, release onto an element, and focus the editor.
- Save a non-empty note and show its isolated note pin.
- Open read-only preview without rendering or focusing the editor.
- Tap the underlying page to dismiss the preview while preserving the page’s native click.
- Enter edit mode from preview, change color, and delete the note.
- Create a text-range note from native touch selection and open its preview pin.
- Browser `pageerror` events are asserted empty in the primary element flow.

**Implementation checklist**

- [x] Explicit note pin for non-empty element and range notes.
- [x] Read-only bottom preview with no automatic keyboard.
- [x] Explicit edit transition to the existing editor.
- [x] Outside interaction dismisses preview without consuming the webpage action.
- [x] Pin geometry updates on scroll and resize.
- [x] Dedicated mobile notebook aggregation entry, visually distinct from draggable colors.
- [x] 390 × 844 visual comparison and focused-region QA.

**Follow-up polish**

- P3: consider optical tuning of the edit label weight after evaluating on physical iOS and Android devices.
- P3: consider device-specific bottom safe-area tuning for browsers with persistent bottom chrome.

final result: passed
