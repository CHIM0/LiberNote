import { beforeEach, describe, expect, it } from 'vitest';
import {
  captureElementAnchor,
  captureRangeAnchor,
  resolveAnchor,
} from '../src/content/anchor-service';

describe('AnchorService interface', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<main><p id="intro">Hello <strong>modern</strong> LiberNote</p></main>';
  });

  it('captures and restores an element', () => {
    const element = document.querySelector('#intro');
    expect(element).not.toBeNull();
    const anchor = captureElementAnchor(element!);
    expect(resolveAnchor(anchor)).toBe(element);
  });

  it('captures and restores a text range', () => {
    const text = document.querySelector('strong')?.firstChild;
    expect(text).not.toBeNull();
    const range = document.createRange();
    range.setStart(text!, 0);
    range.setEnd(text!, 6);
    const anchor = captureRangeAnchor(range);
    expect(resolveAnchor(anchor)?.toString()).toBe('modern');
  });

  it('returns null when the quoted text changed', () => {
    const text = document.querySelector('strong')?.firstChild;
    const range = document.createRange();
    range.selectNodeContents(text!);
    const anchor = captureRangeAnchor(range);
    text!.textContent = 'legacy';
    expect(resolveAnchor(anchor)).toBeNull();
  });
});
