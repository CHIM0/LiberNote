import { describe, expect, it } from 'vitest';
import { editorReducer, initialEditorState } from '../src/content/editor-state';

describe('editor state interface', () => {
  it('moves through disabled, selecting, selected, and editing', () => {
    const selecting = editorReducer(initialEditorState, { type: 'toggle' });
    expect(selecting.mode).toBe('selecting');
    const element = document.createElement('p');
    const selected = editorReducer(selecting, {
      type: 'select',
      target: { kind: 'element', value: element, note: null },
    });
    expect(selected.mode).toBe('selected');
    expect(editorReducer(selected, { type: 'edit' }).mode).toBe('editing');
    expect(editorReducer(selected, { type: 'toggle' })).toEqual(initialEditorState);
  });
});
