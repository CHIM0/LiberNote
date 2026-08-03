import React, {useEffect, useState} from "react";
import { NotesStorage } from "../utils";
import "./pathcontent.scss"
import NoteContainer from './NoteContainer';
function PathContent({site, path}){
    const [noteList, setNoteList] = useState([]);
    const [notes, setNotes] = useState([]);
    useEffect(() => {
        NotesStorage.getNoteList(site, path).then(res => {
            setNoteList(res);
        });
    },[site, path]);
    useEffect(() => {
        Promise.all(noteList.map(nodeid => NotesStorage.getNote(nodeid))).then(res =>{
            setNotes(res.filter(Boolean));
        })
    }, [noteList])
    return(
        <div className="path-content">
            {
                notes.map(note => <NoteContainer key={note.noteid} note={note}/>)
            }
        </div>
    )
}
export default PathContent;
