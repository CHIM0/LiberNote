export const LIBERNOTE_MARKER_ATTRIBUTE = 'data-libernote-marker';

export function isLiberNoteMarker(element) {
    return element?.nodeType === 1
        && element.getAttribute?.(LIBERNOTE_MARKER_ATTRIBUTE) === 'true';
}
