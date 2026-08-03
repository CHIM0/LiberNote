import React,{useState} from "react";
import * as ReactDOMClient from "react-dom/client";
import Main from "./Main";
import {
    HashRouter,
    Routes,
    Route,
} from "react-router-dom";
import {get} from "../chrome"
import SiteContent from "./SiteContent";
import PathContent from "./PathContent";
const container = document.getElementById("root");
const root = ReactDOMClient.createRoot(container);

const Iframe = ()=>{
    const [src, setSrc] = useState("https://www.baidu.com");
    //自动添加协议前缀
    const onTextAreaChange = (e)=>{
        let url = e.target.value;
        if(url.indexOf("https://")<0 && url.indexOf("http://")<0){
            url = "https://"+url;
        }
        setSrc(url);
    }
    return (<>
        <div>常用网站iframe测试</div>
        <textarea onBlur={onTextAreaChange} style={{display:'block'}}></textarea>
        <iframe id="frame" style={{width:"100vw", height:"800px"}} src={src}></iframe>
    </>)
}


root.render(
    <HashRouter>
        <Routes>
            <Route path="/" element={<Main />}>
                <Route index element={<SiteContent/>}></Route>
                <Route path="notes">
                    <Route path=":site" element={<SiteContent />}>
                        <Route index element={<PathContent/>}></Route>
                        <Route path=":path" element={<PathContent />}></Route>
                    </Route>
                </Route>
                <Route
                    path="*"
                    element={<SiteContent/>}
                />
            </Route>
            
        </Routes>
        <Iframe/>
    </HashRouter>
  );
// get('https://reactjs.org/').then(res=>{console.log('https://reactjs.org/',res)})