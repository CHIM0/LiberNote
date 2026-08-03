import React, {useEffect, useState} from "react";
import SidebarButton from "./SiderbarButton";
import { NotesStorage } from "../utils";
import PathContent from './PathContent';
function SiteContent({site}){
    const [pageList, setPageList] = useState({});
    const [selectedPath, setSelectedPath] = useState(null);
    useEffect(() => {
        let pagelist = {};
        NotesStorage.getPageList(site).then(res => {
            let promises = [];
            for(let item of res){
                pagelist[item] = {
                    count:0
                };
                promises.push(NotesStorage.getNoteList(site,item).then(res => {
                    pagelist[item].count = res.length;
                }));
            }
            Promise.all(promises).then(() => {
                setPageList(pagelist);
                setSelectedPath(current => current && res.includes(current) ? current : res[0] ?? null);
            });
        });
    }, [site]);
    return(
        <div className="site-content">
            <div className="path-main">
                <div className="path-content-sider">
                    {
                        Object.keys(pageList).map((item,index)=>{
                            return <SidebarButton key={item} active={selectedPath === item} onClick={() => setSelectedPath(item)}>
                                <span className="siderbar-button-text-long"> {item} </span>
                                <span className="siderbar-button-num">{pageList[item].count}</span>
                            </SidebarButton>
                        })
                    }
                </div>
                {selectedPath ? <PathContent site={site} path={selectedPath}/> : <div className="path-content">这个站点还没有笔记。</div>}
            </div>
        </div>
    )
}
export default SiteContent;
