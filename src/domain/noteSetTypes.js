/**
 * @typedef {{siteKey:string, setId:string}} NoteSetRef
 * @typedef {{siteKey:string, setId:string, noteId:string}} NoteRef
 * @typedef {{setId:string, siteKey:string, name:string, isDefault:boolean, createdAt:string, updatedAt:string}} NoteSet
 * @typedef {{scope:'active'|'all', sites?:string[], setRefs?:NoteSetRef[], pathname?:string, includeRepresentation?:boolean}} NoteQuery
 * @typedef {{sites?:string[], setRefs:NoteSetRef[]}} BackupSelection
 * @typedef {{siteKey:string, sourceSetId:string, mode:'merge'|'replace'|'new', targetSetId?:string, newName?:string}} ImportMapping
 * @typedef {{mappings:ImportMapping[], additions:number, replacements:number, conflicts:number, warnings:string[], estimatedBytes:number}} ImportPlan
 */

const NOTE_SET_NAME_LIMITS = Object.freeze({min:1, max:40});

export {NOTE_SET_NAME_LIMITS};
