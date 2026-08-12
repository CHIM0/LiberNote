// Compatibility exports keep the product-facing call sites unchanged while the
// implementations live behind focused modules.
export { pseudoTest, deleteFixed } from './domDiagnostics';
export { NotesStorage } from '../storage/NotesStorage';
export { BackupModule } from '../storage/BackupModule';
export { NoteSetStore } from '../storage/NoteSetStore';
export { NoteRepository } from '../storage/NoteRepository';
export { AgentStore } from '../storage/AgentStore';
export { AgentService } from '../agent/AgentService';
