import React, {Component, useEffect, useState} from "react";
import { useParams,useNavigate } from "react-router-dom";
import { NotesStorage } from "../utils";
import "./pathcontent.scss"
import "./notecontainer.scss"
function getStyle(stylename){
    switch(stylename){
        case 'blue':
            return "rgba(111,125,255,0.15)";
        case 'yellow':
            return "rgba(245,245,87,0.25)";
        case 'green':
            return "rgba(115,237,95,0.25)";
        case 'default':
            return "rgba(255,171,171,0.25)";
    }
    return 'rgba(255,171,171,0.25)';
}
function PathContent(){
    const params = useParams();
    const navigate = useNavigate();
    const [noteList, setNoteList] = useState([]);
    const [notes, setNotes] = useState([]);
    useEffect(() => {
        if(!params.path){
            if(params.site){
                NotesStorage.getPageList(params.site).then(res => {
                    if(res.length > 0){
                        navigate(`/notes/${params.site}/${res[0].split('/').join('-LN-')}`);
                    }
                })
            }
            return;
        }
        if(!params.site)return;
        NotesStorage.getNoteList(params.site,params.path.split('-LN-').join('/')).then(res => {
            setNoteList(res);
        });
    },[params.path]);
    useEffect(() => {
        Promise.all(noteList.map(nodeid => NotesStorage.getNote(nodeid))).then(res =>{
            console.log(res);
            setNotes(res);
        })
    }, [noteList])
    return(
        <div className="path-content">
            {
                notes.map((item,index)=>{
                    if(item.type === 'element'){
                        return <div key={index} className="element-note-container" style={{backgroundColor: getStyle(item.style)}}>
                            <img className="element-note-pic" src={item.pic}></img>
                            {item.comment?<div className="textArea">{item.comment}</div>:null}
                        </div>
                    }else if(item.type === 'range'){
                        return <div key={index} className="text-note-container" style={{backgroundColor: getStyle(item.style)}}>
                            <span style={{backgroundColor: getStyle(item.style)}}>{item.text}</span>
                            {item.comment?<div className="textArea">{item.comment}</div>:null}
                        </div>
                    }
                })
            }
        </div>
    )
}
export default PathContent;
