import type { Note } from '../domain/note';

export type SelectionTarget =
  | { kind: 'element'; value: Element; note: Note | null }
  | { kind: 'range'; value: Range; note: Note | null };

export type EditorState =
  | { mode: 'disabled'; target: null }
  | { mode: 'selecting'; target: null }
  | { mode: 'selected'; target: SelectionTarget }
  | { mode: 'editing'; target: SelectionTarget };

export type EditorAction =
  | { type: 'toggle' }
  | { type: 'select'; target: SelectionTarget }
  | { type: 'edit' }
  | { type: 'finish-editing' }
  | { type: 'clear' };

export const initialEditorState: EditorState = { mode: 'disabled', target: null };

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'toggle':
      return state.mode === 'disabled'
        ? { mode: 'selecting', target: null }
        : { mode: 'disabled', target: null };
    case 'select':
      return state.mode === 'disabled' ? state : { mode: 'selected', target: action.target };
    case 'edit':
      return state.mode === 'selected' ? { mode: 'editing', target: state.target } : state;
    case 'finish-editing':
      return state.mode === 'editing' ? { mode: 'selected', target: state.target } : state;
    case 'clear':
      return state.mode === 'disabled'
        ? { mode: 'disabled', target: null }
        : { mode: 'selecting', target: null };
  }
}
