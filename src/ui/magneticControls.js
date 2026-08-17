import './magnetic-controls.scss';

const clamp = value => Math.max(-1, Math.min(1, value));

function installMagneticControls({root = document, selector, shellStrength = 2.2, iconStrength = 4.4} = {}){
    if(!selector || !globalThis.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return () => {};
    if(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => {};

    let active = null;
    let frame = null;
    let latestPoint = null;

    const belongsToRoot = element => root === document || root.contains?.(element);
    const findControl = target => {
        const control = target?.closest?.(selector) ?? null;
        return control && belongsToRoot(control) && !control.matches(':disabled, [aria-disabled="true"]')
            ? control
            : null;
    };
    const writePosition = () => {
        frame = null;
        if(!active || !latestPoint) return;
        const rect = active.getBoundingClientRect();
        if(!rect.width || !rect.height) return;
        const x = clamp((latestPoint.x - rect.left - rect.width / 2) / (rect.width / 2));
        const y = clamp((latestPoint.y - rect.top - rect.height / 2) / (rect.height / 2));
        active.style.setProperty('--ln-magnetic-x', `${(x * shellStrength).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-y', `${(y * shellStrength).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-icon-x', `${(x * iconStrength).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-icon-y', `${(y * iconStrength).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-content-x', `${(x * iconStrength * .58).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-content-y', `${(y * iconStrength * .58).toFixed(2)}px`);
        active.style.setProperty('--ln-magnetic-light-x', `${((x + 1) * 50).toFixed(1)}%`);
        active.style.setProperty('--ln-magnetic-light-y', `${((y + 1) * 50).toFixed(1)}%`);
    };
    const reset = element => {
        if(!element) return;
        element.dataset.lnMagnetic = 'idle';
        element.style.setProperty('--ln-magnetic-x', '0px');
        element.style.setProperty('--ln-magnetic-y', '0px');
        element.style.setProperty('--ln-magnetic-icon-x', '0px');
        element.style.setProperty('--ln-magnetic-icon-y', '0px');
        element.style.setProperty('--ln-magnetic-content-x', '0px');
        element.style.setProperty('--ln-magnetic-content-y', '0px');
        element.style.setProperty('--ln-magnetic-light-x', '50%');
        element.style.setProperty('--ln-magnetic-light-y', '35%');
    };
    const activate = control => {
        if(active === control) return;
        reset(active);
        active = control;
        if(active){
            active.dataset.lnMagnetic = 'active';
            active.dataset.lnMagneticKind = active.textContent?.trim() ? 'text' : 'icon';
        }
    };
    const onPointerMove = event => {
        const control = findControl(event.target);
        activate(control);
        if(!active) return;
        latestPoint = {x:event.clientX, y:event.clientY};
        if(frame === null) frame = requestAnimationFrame(writePosition);
    };
    const onPointerOut = event => {
        if(!active || active.contains(event.relatedTarget)) return;
        reset(active);
        active = null;
        latestPoint = null;
        if(frame !== null) cancelAnimationFrame(frame);
        frame = null;
    };
    const onFocusIn = event => {
        const control = findControl(event.target);
        if(!control) return;
        reset(active);
        active = control;
        active.dataset.lnMagnetic = 'focus';
    };
    const onFocusOut = event => {
        if(!active || active.contains(event.relatedTarget)) return;
        reset(active);
        active = null;
    };

    root.addEventListener('pointermove', onPointerMove, true);
    root.addEventListener('pointerout', onPointerOut, true);
    root.addEventListener('focusin', onFocusIn, true);
    root.addEventListener('focusout', onFocusOut, true);
    return () => {
        reset(active);
        if(frame !== null) cancelAnimationFrame(frame);
        root.removeEventListener('pointermove', onPointerMove, true);
        root.removeEventListener('pointerout', onPointerOut, true);
        root.removeEventListener('focusin', onFocusIn, true);
        root.removeEventListener('focusout', onFocusOut, true);
    };
}

export {installMagneticControls};
