export const MARK_COLORS = [
    {name: 'default', label: '粉红', value: 'rgba(255,171,171,0.85)'},
    {name: 'blue', label: '蓝色', value: 'rgba(111,125,255,0.85)'},
    {name: 'yellow', label: '黄色', value: 'rgba(245,245,87,0.9)'},
    {name: 'green', label: '绿色', value: 'rgba(115,237,96,0.85)'},
];

export function isTouchInput(targetWindow = window) {
    const navigator = targetWindow.navigator;
    if (navigator?.maxTouchPoints > 0) return true;

    return Boolean(
        targetWindow.matchMedia?.('(pointer: coarse)').matches ||
        targetWindow.matchMedia?.('(any-pointer: coarse)').matches
    );
}

export function selectableElementAtPoint(targetDocument, x, y) {
    const elements = targetDocument.elementsFromPoint?.(x, y) ?? [];
    return elements.find(element => (
        element instanceof targetDocument.defaultView.Element &&
        !element.closest('#libernote-interact-layer') &&
        !element.closest('#libernote-paint-layer')
    )) ?? null;
}
