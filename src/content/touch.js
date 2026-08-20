export const MARK_COLORS = [
    {name: 'default', label: '珊瑚', value: 'rgba(255,124,112,0.92)'},
    {name: 'blue', label: '长春花蓝', value: 'rgba(111,125,255,0.92)'},
    {name: 'yellow', label: '暖黄', value: 'rgba(244,216,61,0.94)'},
    {name: 'green', label: '新绿', value: 'rgba(101,216,102,0.92)'},
];

export function isTouchInput(targetWindow = window) {
    const navigator = targetWindow.navigator;
    const media = query => targetWindow.matchMedia?.(query);
    const primaryCoarse = media?.('(pointer: coarse)').matches ?? false;
    const primaryFine = media?.('(pointer: fine)').matches ?? false;
    // 主指针就是触屏（手机/平板）→ 触屏模式
    if (primaryCoarse) return true;
    // 有触屏能力、且主指针类型不明确（没有鼠标/触控板）时兜底；
    // 带触摸屏的笔记本如果用鼠标（primary: fine），保持桌面模式。
    return Boolean(!primaryFine && navigator?.maxTouchPoints > 0);
}

export function selectableElementAtPoint(targetDocument, x, y) {
    const elements = targetDocument.elementsFromPoint?.(x, y) ?? [];
    return elements.find(element => (
        element instanceof targetDocument.defaultView.Element &&
        element !== targetDocument.body &&
        element !== targetDocument.documentElement &&
        !element.closest('#libernote-interact-layer') &&
        !element.closest('#libernote-paint-layer') &&
        !element.closest('#libernote-liquid-layer')
    )) ?? null;
}

// 判断 ancestor 是否为 node 的 DOM 祖先（用于触屏预览的“停留确认”）
export function isAncestorElement(ancestor, node) {
    return Boolean(
        ancestor && node
        && ancestor !== node
        && typeof ancestor.contains === 'function'
        && ancestor.contains(node)
    );
}
