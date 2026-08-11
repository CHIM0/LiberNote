import {NotesStorage} from './NotesStorage';

// The product-facing boundary for Note Set lifecycle and cross-tab active-set state.
const NoteSetStore = {
    list:siteKey => NotesStorage.listNoteSets(siteKey),
    getActive:siteKey => NotesStorage.getActiveNoteSet(siteKey),
    setActive:(siteKey, setId) => NotesStorage.setActiveNoteSet(siteKey, setId),
    subscribeActive:(siteKey, listener) => NotesStorage.subscribeActiveNoteSet(siteKey, listener),
    create:(siteKey, name, options) => NotesStorage.createNoteSet(siteKey, name, options),
    rename:(siteKey, setId, name) => NotesStorage.renameNoteSet(siteKey, setId, name),
    remove:(siteKey, setId, disposition) => NotesStorage.deleteNoteSet(siteKey, setId, disposition),
};

export {NoteSetStore};
