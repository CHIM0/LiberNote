// 检查网页有多少元素，以及其中多少元素使用了带内容的after，before伪类选择器样式
import {get, set, remove, getAll, replaceAll} from "../chrome";
import getCssSelector from "../content/cssGetter";
import {validateBackup} from './backup';
function pseudoTest(){
    var elements = document.querySelectorAll('*');
    var count = 0;
    var afterCount = 0;
    var beforeCount = 0;
    var afterBeforeCount = 0; // 同时使用after和before伪类选择器样式
    for(var i=0;i<elements.length;i++){
        let haveAfter = window.getComputedStyle(elements[i],'::after').getPropertyValue('content') != 'none'
        let haveBefore = window.getComputedStyle(elements[i],'::before').getPropertyValue('content') != 'none'
        if(haveAfter || haveBefore) count++;
        if(haveAfter && haveBefore) afterBeforeCount++;
        if(haveAfter) afterCount++;
        if(haveBefore) beforeCount++;
    }
    var result = `total:${elements.length},pseudo:${count},after:${afterCount},before:${beforeCount},afterBefore:${afterBeforeCount}`;
    console.log(result);
}
// 删除网页中所有fixed定位元素
function deleteFixed(){
    var elements = document.querySelectorAll('*');
    for(var i=0;i<elements.length;i++){
        if(window.getComputedStyle(elements[i]).getPropertyValue('position') == 'fixed'){
            elements[i].style.display = 'none';
        }
    }
}
// 笔记存储控制
// chrome笔记存储样例
const chromestorage = {
    hostnamelist: ["hostname"],
    "hostname": {
      pathnamelist: ["pathname"],
    },
    "hostname+pathname":{
        notelist: ["noteid"]
    },
    "noteid":{
        hostname: "hostname",
        pathname: "pathname",
        type: "element" | "range",
        noteid: "nanoid",
        style: "red" | "blue" | "green" | "yellow" | "purple" | "orange" | "pink" | "brown" | "black" | "white",
        comment: " 1231231 <div>haha</div> 1231231",
        // 如果是element
        cssSelector: "",
        // 如果是range
        startContainer: {
          cssSelector: "",
          offset: 0,
        },
        startoffset: 0,
        endContainer: {
          cssSelector: "",
          offset: 0,
        },
        endoffset: 0,
        // 是否为脏
        dirty: true,
        pic: "",
        text: "",
    }
  }
const NotesStorage = {
    // 获取指定笔记
    getNote(nanoID){
        return get(nanoID)
    },
    // 获取网页列表
    getSiteList(){
        return get('hostnamelist').then(res=>{
            return res?res:[]
        });
    },
    // 获取指定网页下路径列表
    getPageList(hostname){
        hostname = hostname ? hostname : window.location.hostname;
        return get(hostname).then(res=>res?.pathnamelist ?? []);
    },
    // 获取指定网页下路径下的笔记列表
    getNoteList(hostname, pathname){
        hostname = hostname ? hostname : window.location.hostname;
        pathname = pathname ? pathname : window.location.pathname;
        return get(hostname+pathname).then(res=>res?.notelist ?? []);
    },
    // 修改笔记
    changeNote(nanoID,{style,comment,pic}){
        return get(nanoID).then(res=>{
            res.style = style?style:res.style;
            res.comment = comment || comment === '' ?comment:res.comment;
            res.pic = pic || pic === '' ?pic:res.pic;
            return set(nanoID,res);
        });
    },
    // 添加元素类笔记
    addElementNote(element, pic,nanoID, style, comment){
        let note = {
            type: "element",
            noteid: nanoID,
            style: style?style:"default",
            comment: comment?comment:"",
            pic: pic,
            cssSelector: getCssSelector(element),
            pathname: window.location.pathname,
            hostname: window.location.hostname,
            url: window.location.href,
        }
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
    // 添加文本类笔记
    addRangeNote(range, nanoID,style, comment){
        let note = {
            type: "range",
            noteid: nanoID,
            style: style?style:"default",
            comment: comment ? comment : "",
            startContainer: {
                cssSelector: getCssSelector(range.startContainer.parentElement),
                offset: findOffset(range.startContainer),
            },
            startOffset: range.startOffset,
            endContainer: {
                cssSelector: getCssSelector(range.endContainer.parentElement),
                offset: findOffset(range.endContainer),
            },
            endOffset: range.endOffset,
            pathname: window.location.pathname,
            hostname: window.location.hostname,
            url: window.location.href,
            text: range.toString(),
        }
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
    // 删除指定笔记
    async deleteNote(nanoID){
        // 从列表中删除
        let note = await get(nanoID);
        let hostname = note.hostname;
        let pathname = note.pathname;
        let temp = await get(hostname+pathname);
        let notelist = temp.notelist;
        notelist = notelist.filter(item=>item!==nanoID);
        // 如果notelist清空，则删除hostname+pathname项
        if(notelist.length === 0){
            await remove(hostname+pathname);
            temp = await get(hostname);
            let pathnamelist = temp.pathnamelist;
            pathnamelist = pathnamelist.filter(item=>item!==pathname);
            // 如果pathnamelist清空，则删除hostname项, 同时删除hostnamelist中的hostname项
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
    async getCurPageNotes(){
        let hostname = window.location.hostname;
        let pathname = window.location.pathname;
        let temp = await get(hostname+pathname);
        let noteList = temp?.notelist ? temp.notelist : [];
        let notes = [];
        for(let i=0;i<noteList.length;i++){
            let note = await get(noteList[i]);
            notes.push(note);
        }
        return notes;
    },
    async getCurSiteNotes(){
        let hostname = window.location.hostname;
        let temp = await get(hostname);
        let pathnamelist = temp?.pathnamelist ?? [];
        let notes = [];
        for(let i=0;i<pathnamelist.length;i++){
            let page = await get(hostname+pathnamelist[i]);
            let notelist = page?.notelist ?? [];
            for(let j=0;j<notelist.length;j++){
                let note = await get(notelist[j]);
                notes.push(note);
            }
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
function findOffset(textnode){
    let offset = -1;
    let parent = textnode.parentElement;
    let children = parent.childNodes;
    for(let i = 0; i < children.length; i++){
        if(children[i] === textnode){
            offset = i;
            break;
        }
    }
    return offset;
}
export { pseudoTest, deleteFixed, NotesStorage};
