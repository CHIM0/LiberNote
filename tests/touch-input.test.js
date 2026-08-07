import {describe, expect, it} from 'vitest';
import {isTouchInput} from '../src/content/touch';

function fakeWindow({maxTouchPoints = 0, coarse = false, fine = false} = {}) {
    return {
        navigator: {maxTouchPoints},
        matchMedia: query => ({
            matches: query.includes('coarse') ? coarse : (query.includes('fine') ? fine : false),
        }),
    };
}

describe('touch input detection', () => {
    it('detects devices that report touch points', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5}))).toBe(true);
    });

    it('detects coarse primary or secondary pointers', () => {
        expect(isTouchInput(fakeWindow({coarse: true}))).toBe(true);
    });

    it('keeps mouse-only devices in desktop mode', () => {
        expect(isTouchInput(fakeWindow())).toBe(false);
    });

    it('keeps touch-capable laptops with a fine primary pointer in desktop mode', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5, fine: true}))).toBe(false);
    });

    it('uses touch mode when the primary pointer is coarse', () => {
        expect(isTouchInput(fakeWindow({maxTouchPoints: 5, coarse: true}))).toBe(true);
    });
});
