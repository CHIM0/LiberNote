export const MARK_COLORS = [
    {name: 'default', label: '珊瑚', value: 'rgba(255,124,112,0.92)'},
    {name: 'blue', label: '长春花蓝', value: 'rgba(111,125,255,0.92)'},
    {name: 'yellow', label: '暖黄', value: 'rgba(244,216,61,0.94)'},
    {name: 'green', label: '新绿', value: 'rgba(101,216,102,0.92)'},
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
