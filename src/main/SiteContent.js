import React, {Component, useEffect, useState} from "react";
import { Outlet,useParams, useNavigate } from "react-router-dom";
import SidebarButton from "./SiderbarButton";
import { NotesStorage } from "../utils";
function SiteContent(){
    const params = useParams();
    const [pageList, setPageList] = useState({});
    const navigate = useNavigate();
    useEffect(() => {
        if(!params.site)return;
        let pagelist = {};
        NotesStorage.getPageList(params.site).then(res => {
            let promises = [];
            for(let item of res){
                pagelist[item] = {
                    count:0
                };
                promises.push(NotesStorage.getNoteList(params.site,item).then(res => {
                    pagelist[item].count = res.length;
                    return;
                }))
            }
            Promise.all(promises).then(() => {
                setPageList(pagelist);
            })
            if(res.length > 0){
                navigate(`/notes/${params.site}/${res[0].split('/').join('-LN-')}`);
            };
        })
    }, [params.site])
    return(
        <div className="site-content">
            <div className="path-main">
                <div className="path-content-sider">
                    {
                        Object.keys(pageList).map((item,index)=>{
                            return <SidebarButton key={index} path={'/notes/'+params.site+'/'+item.split('/').join('-LN-')}>
                                <span className="siderbar-button-text-long"> {item} </span>
                                <span className="siderbar-button-num">{pageList[item].count}</span>
                            </SidebarButton>
                        })
                    }
                </div>
                <Outlet />
            </div>
        </div>
    )
}
export default SiteContent;
