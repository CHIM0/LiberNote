import {describe, expect, it} from 'vitest';
import {isTouchInput} from '../src/content/touch';

function fakeWindow({maxTouchPoints = 0, coarse = false} = {}) {
    return {
        navigator: {maxTouchPoints},
        matchMedia: query => ({
            matches: coarse && query.includes('coarse'),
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
});
