import {NotesStorage} from './NotesStorage';

// All public note operations take a composite NoteRef; string IDs remain only in
// the NotesStorage compatibility facade for legacy callers during migration.
const NoteRepository = {
    find:value => NotesStorage.getNote(value),
    findSummary:value => NotesStorage.getNote(value, {includeRepresentation:false}),
    query:query => NotesStorage.getAllNotes(query),
    page:(siteKey, pathname, setId, options) => NotesStorage.getPageNotes(siteKey, pathname, setId, options),
    set:(siteKey, setId, options) => NotesStorage.getNotesForSet(siteKey, setId, options),
    update:(ref, patch) => NotesStorage.changeNote(ref, patch),
    remove:ref => NotesStorage.deleteNote(ref),
};

export {NoteRepository};
