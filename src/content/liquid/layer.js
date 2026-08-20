/**
 * Create/reuse the fixed Safari liquid canvas immediately below the SVG paint
 * layer. Keeping this DOM-only helper separate makes insertion order and
 * single-layer behavior directly testable without mounting the whole content
 * React tree.
 */
export function createLiquidCanvasRoot(documentRef = globalThis.document, paintLayer) {
    const existing = documentRef.getElementById?.('libernote-liquid-layer');
    if(existing) return existing;
    const canvas = documentRef.createElement('canvas');
    canvas.setAttribute('id', 'libernote-liquid-layer');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '9998';
    if(paintLayer?.parentNode){
        paintLayer.parentNode.insertBefore(canvas, paintLayer);
    }else{
        documentRef.body.appendChild(canvas);
    }
    return canvas;
}
