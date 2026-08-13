# Design QA

- Source visual truth: `/Users/hongshen/.codex/generated_images/019ff5bf-24bd-7771-8af3-62cbcff73f65/exec-e9ee6667-558a-46d0-942e-8dc9c5de7752.png`
- Implementation capture: `/tmp/libernote-static-rail-corner-fixed.png`
- Viewport: 900 × 500 CSS px at device scale factor 1
- Source pixels: 1619 × 972
- Implementation pixels: 900 × 500
- State: desktop, light appearance, note rail collapsed, static trigger at its right-edge anchor
- Focused implementation evidence: `/tmp/libernote-static-rail-corner-fixed-zoom.png`

## Comparison method

The reference and implementation toolbar regions were compared at matched desktop density. The implementation intentionally keeps the product's existing 190 × 58 toolbar footprint instead of adopting the concept image's enlarged proportions; silhouette, edge position, curvature, visual hierarchy, and control alignment were checked in the full-page and focused captures.

## Required fidelity surfaces

- Typography: unchanged from the existing injected toolbar.
- Spacing and layout: the trigger rests near the right edge without entering the toolbar's corner radius; the rail remains centered on the trigger when expanded.
- Shape: the bump and toolbar share one continuous closed surface with a rounded left shoulder and a right shoulder that flows directly into the toolbar's outer corner.
- Color and effects: the liquid surface reuses the toolbar's light and dark gradients, border treatment, highlight, and elevation.
- Assets: the caret remains the existing Phosphor icon; no substitute text symbol or raster placeholder was introduced.
- Copy and accessibility: existing Chinese accessible labels and `aria-expanded` behavior are preserved.

## Interaction verification

- Pointer movement does not move or deform the bump.
- The arrow remains fixed at the 144 px anchor.
- The raised bump uses mirrored control points around the 144 px arrow center and ends exactly where the original 20 px top-right corner begins.
- Hover keeps the button surface transparent: the up arrow bounces upward and the down arrow bounces downward.
- Expanding and collapsing the rail preserves trigger and track alignment.
- Light and dark appearances both preserve the continuous silhouette.

## Comparison history

1. Early concepts placed a separate raised button above the toolbar, which made the shoulder connection appear detached.
2. The selected direction moved the trigger toward the right edge and treated the bump as part of the toolbar surface.
3. Pointer-follow deformation was removed after hands-on review. The final implementation uses a fixed continuous shape and broad cubic shoulders while retaining the existing compact toolbar dimensions.

## Findings

- P0: none.
- P1: none.
- P2: none.
- P3: none requiring a code change. The implementation is more compact than the concept image by design because it preserves the production toolbar footprint.

final result: passed
