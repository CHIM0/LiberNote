import React, {Component, useEffect, useState} from "react";
import "./main.scss";
import logo from "../static/img/logo.png";
import { Outlet, useNavigate,useParams } from "react-router-dom"
import Button from "./Button"
import SiteContent from "./SiteContent";
import SiderbarButton from "./SiderbarButton";
import { NotesStorage } from "../utils";
import { Input } from "postcss";
function Main() {
  const [siteList, setSiteList] = useState([]);
  const [noteCount, setNoteCount] = useState(0);
  const navigate = useNavigate();
  const params = useParams();
  useEffect(() => {
    // 初始化路由，选择最新的路由
    // 获取网页列表
    console.log('init', params.site, params.path);
    NotesStorage.getSiteList().then(res => {
      setSiteList(res);
      if(params.site&&params.path){
        navigate(`/notes/${params.site}/${params.path}`);
      }else{
        if(res.length > 0){
          navigate(`/notes/${res[0]}`);
        }
      }
    });
  },[])
  const downloadHandle = () => {
    chrome.storage.local.get(null, function(items) { // null implies all items
      // Convert object to a string.
      var result = JSON.stringify(items);
      // Save as file
      var url = 'data:application/json;base64,' + btoa(unescape(encodeURIComponent(result)));
      let date = new Date().toLocaleString().split(':').join('_').split('/').join('_').split(' ').join('_');
      chrome.downloads.download({
          url: url,
          filename: `LiberNote_${date}.json`
      });
    });
  }
  const fileHandler = (e) => {
    var selectedFile = e.target.files[0];
    var name = selectedFile.name;//读取选中文件的文件名
    var size = selectedFile.size;//读取选中文件的大小
    console.log("文件名:"+name+"大小："+size);
    var reader = new FileReader();//这里是核心！！！读取操作就是由它完成的。
      reader.readAsText(selectedFile);//读取文件的内容
      reader.onload = function(){
          console.log("读取结果：", this.result);//当读取完成之后会回调这个函数，然后此时文件的内容存储到了result中。直接操作即可。
          console.log("读取结果转为JSON：");
          let json = JSON.parse(this.result);
          console.log(json);
      };
  }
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
          let count = 0;
            Object.keys(pagelist).forEach(item => {
              pagelist[item].count && (count += pagelist[item].count);
            })
            setNoteCount(count);
        })
    })
}, [params.site])
    return (
        <div className="main-content">
          <div className="sider">
            <div className="logo">
              <img src={logo}></img>
            </div>
            <div className="site-content-sider">
              {
                siteList.map((item,index)=>{
                  return <SiderbarButton className="siderbarbutton" key={index} path={'notes/'+item}>
                    <div className="icon" style={{backgroundImage: `url('http://${item}/favicon.ico')`,backgroundColor:"black"}}></div>
                    <span className="siderbar-button-text"> {item} </span> 
                    <span className="siderbar-button-num" style={{opacity: params.site === item?1:0}}>{params.site === item?noteCount:''}</span>
                  </SiderbarButton>
                })
              }
              <Button handler={downloadHandle}></Button>
              <input type="file" accept="application/json" onChange={fileHandler}></input>
            </div>
          </div>
          <Outlet/>
        </div>
    );
}
export default Main;
