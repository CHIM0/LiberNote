import {get, set, remove, getAll, replaceAll} from "../chrome/storage";
import {validateBackup} from './backup';
import {
    isSupportedElementAnchor,
    isSupportedRangeAnchor,
} from '../domain/anchorSchema';

async function readIndexedNotes(pageKey) {
    const page = await get(pageKey);
    const noteList = page?.notelist ?? [];
    const indexedNotes = await Promise.all(noteList.map(async noteid => ({
        noteid,
        note:await get(noteid),
    })));
    const validEntries = indexedNotes.filter(entry => entry.note);
    if(validEntries.length !== noteList.length){
        await set(pageKey, {
            ...page,
            notelist:validEntries.map(entry => entry.noteid),
        });
    }
    return validEntries.map(entry => entry.note);
}

// This module owns the Chrome storage schema. Callers use NotesStorage
// instead of depending on host/path/note index keys directly.
const NotesStorage = {
    getNote(nanoID){
        return get(nanoID)
    },
    getSiteList(){
        return get('hostnamelist').then(res=>{
            return res?res:[]
        });
    },
    getPageList(hostname){
        hostname = hostname ? hostname : window.location.hostname;
        return get(hostname).then(res=>res?.pathnamelist ?? []);
    },
    getNoteList(hostname, pathname){
        hostname = hostname ? hostname : window.location.hostname;
        pathname = pathname ? pathname : window.location.pathname;
        return get(hostname+pathname).then(res=>res?.notelist ?? []);
    },
    changeNote(nanoID,{style,comment,pic,anchor,domSnapshot,title,tags,favorite}){
        if(anchor !== undefined && !isSupportedElementAnchor(anchor)){
            throw new Error('元素锚点格式不受支持');
        }
        return get(nanoID).then(res=>{
            if(!res) return undefined;
            res.style = style?style:res.style;
            res.comment = comment || comment === '' ?comment:res.comment;
            res.pic = pic || pic === '' ?pic:res.pic;
            if(anchor !== undefined) res.anchor = anchor;
            if(domSnapshot !== undefined) res.domSnapshot = domSnapshot;
            if(title !== undefined) res.title = title;
            if(tags !== undefined) res.tags = Array.isArray(tags) ? tags : [];
            if(favorite !== undefined) res.favorite = Boolean(favorite);
            if(style !== undefined || comment !== undefined || title !== undefined || tags !== undefined || favorite !== undefined){
                res.updatedAt = new Date().toISOString();
            }
            return set(nanoID,res);
        });
    },
    setMountState(nanoID, mountState, mountReason){
        return get(nanoID).then(res=>{
            if(!res) return undefined;
            res.mountState = mountState;
            if(mountReason !== undefined) res.mountReason = mountReason;
            else delete res.mountReason;
            res.mountCheckedAt = new Date().toISOString();
            return set(nanoID,res);
        });
    },
    addElementNote(element, pic,nanoID, style, comment, metadata = {}){
        if(!isSupportedElementAnchor(metadata.anchor)){
            throw new Error('创建元素笔记需要受支持的元素锚点');
        }
        const page = metadata.page ?? window.location;
        let note = {
            type: "element",
            noteid: nanoID,
            style: style?style:"default",
            comment: comment?comment:"",
            pic: pic,
            anchor: metadata.anchor,
            pathname: page.pathname,
            hostname: page.hostname,
            url: page.href,
            title: '',
            tags: [],
            favorite: false,
            mountState: 'unknown',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        if(metadata.domSnapshot) note.domSnapshot = metadata.domSnapshot;
        if(metadata.mountState) note.mountState = metadata.mountState;
        let addhostnameList = get('hostnamelist').then(res=>{
            res = res?res:[];
            if(!res.includes(note.hostname)){
                res.push(note.hostname);
                return set('hostnamelist',res);
            }
            return res;
        });
        let addpathnameList = get(note.hostname).then(res=>{
            res = res?res:{
                pathnamelist:[]
            };
            if(!res.pathnamelist.includes(note.pathname)){
                res.pathnamelist.push(note.pathname);
                return set(note.hostname,res);
            }
            return res;
        });
        let addnoteList = get(note.hostname+note.pathname).then(res=>{
            res = res?res:{
                notelist:[]
            };
            res.notelist.push(note.noteid);
            return set(note.hostname+note.pathname,res);
        });
        return Promise.all([set(note.noteid, note), addhostnameList, addpathnameList, addnoteList]);
    },
    addRangeNote(range, nanoID,style, comment, metadata = {}){
        if(!isSupportedRangeAnchor(metadata.rangeAnchor)){
            throw new Error('创建文本笔记需要受支持的文本锚点');
        }
        let note = {
            type: "range",
            noteid: nanoID,
            style: style?style:"default",
            comment: comment ? comment : "",
            rangeAnchor: metadata.rangeAnchor,
            pathname: window.location.pathname,
            hostname: window.location.hostname,
            url: window.location.href,
            text: range.toString(),
            title: '',
            tags: [],
            favorite: false,
            mountState: 'unknown',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        if(metadata.mountState) note.mountState = metadata.mountState;
        let addhostnameList = get('hostnamelist').then(res=>{
            res = res?res:[];
            if(!res.includes(note.hostname)){
                res.push(note.hostname);
                return set('hostnamelist',res);
            }
            return res;
        });
        let addpathnameList = get(note.hostname).then(res=>{
            res = res?res:{
                pathnamelist:[]
            };
            if(!res.pathnamelist.includes(note.pathname)){
                res.pathnamelist.push(note.pathname);
                return set(note.hostname,res);
            }
            return res;
        });
        let addnoteList = get(note.hostname+note.pathname).then(res=>{
            res = res?res:{
                notelist:[]
            };
            res.notelist.push(note.noteid);
            return set(note.hostname+note.pathname,res);
        });
        return Promise.all([set(note.noteid, note), addhostnameList, addpathnameList, addnoteList]);
    },
    async deleteNote(nanoID){
        let note = await get(nanoID);
        if(!note) return undefined;
        let hostname = note.hostname;
        let pathname = note.pathname;
        let temp = await get(hostname+pathname);
        let notelist = temp.notelist;
        notelist = notelist.filter(item=>item!==nanoID);
        if(notelist.length === 0){
            await remove(hostname+pathname);
            temp = await get(hostname);
            let pathnamelist = temp.pathnamelist;
            pathnamelist = pathnamelist.filter(item=>item!==pathname);
            if(pathnamelist.length === 0){
                await remove(hostname);
                let hostnamelist = await get('hostnamelist');
                hostnamelist = hostnamelist.filter(item=>item!==hostname);
                await set('hostnamelist',hostnamelist);
            }else{
                await set(hostname,{
                    pathnamelist: pathnamelist,
                });
            }
        }else{
            await set(hostname+pathname,{
                notelist: notelist,
            });
        }
        return remove(nanoID);
    },
    async getAllNotes(){
        const hostnames = await this.getSiteList();
        const notes = [];
        for(const hostname of hostnames){
            const pathnames = await this.getPageList(hostname);
            for(const pathname of pathnames){
                notes.push(...await readIndexedNotes(hostname+pathname));
            }
        }
        return notes;
    },
    async getCurPageNotes(){
        let hostname = window.location.hostname;
        let pathname = window.location.pathname;
        return readIndexedNotes(hostname+pathname);
    },
    async getCurSiteNotes(){
        let hostname = window.location.hostname;
        let temp = await get(hostname);
        let pathnamelist = temp?.pathnamelist ?? [];
        let notes = [];
        for(let i=0;i<pathnamelist.length;i++){
            notes.push(...await readIndexedNotes(hostname+pathnamelist[i]));
        }
        return notes;
    },
    setDirty(nanoID){
        return get(nanoID).then(res=>{
            res['dirty'] = true;
            return set(nanoID, res);
        })
    },
    exportData(){
        return getAll();
    },
    importData(data){
        return replaceAll(validateBackup(data));
    },
}

export { NotesStorage };
