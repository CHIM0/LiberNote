import React from "react";
import "./notecontainer.scss";
import DomSnapshotFrame from './DomSnapshotFrame';
import {isValidDomSnapshot} from '../domain/domSnapshot';
function getStyle(stylename){
    const colors = {
        blue: "rgba(111,125,255,0.15)",
        yellow: "rgba(245,245,87,0.25)",
        green: "rgba(115,237,95,0.25)",
        default: "rgba(255,171,171,0.25)",
    };
    return colors[stylename] ?? colors.default;
}
function NoteContainer({note}) {
    const backgroundColor = getStyle(note.style);
    const hasDomSnapshot = note.type === 'element' && isValidDomSnapshot(note.domSnapshot);
    const openOriginal = () => {
        const url = note.url ?? `https://${note.hostname}${note.pathname}`;
        chrome.tabs.create({url});
    };
    return (
        <div className={note.type === 'element' ? 'element-note-container' : 'text-note-container'} style={{backgroundColor}}>
            {hasDomSnapshot ? <DomSnapshotFrame snapshot={note.domSnapshot}/> : null}
            {note.type === 'element' && !hasDomSnapshot && note.pic ? <img className="element-note-pic" data-screenshot-fallback="true" src={note.pic} alt="笔记页面截图"/> : null}
            {note.type === 'range' ? <span style={{backgroundColor}}>{note.text}</span> : null}
            {note.comment ? <div className="textArea">{note.comment}</div> : null}
            <button type="button" className="open-note" onClick={openOriginal}>打开原页面</button>
        </div>
    );
}
export default NoteContainer;
