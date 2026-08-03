import React, {useEffect, useState} from "react";
import "./main.scss";
import logo from "../static/img/logo.png";
import SiderbarButton from "./SiderbarButton";
import SiteContent from './SiteContent';
import {NotesStorage} from "../utils";

function Main() {
  const [siteList, setSiteList] = useState([]);
  const [selectedSite, setSelectedSite] = useState(null);
  const [status, setStatus] = useState('');
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    NotesStorage.getSiteList().then(res => {
      setSiteList(res);
      setSelectedSite(current => current && res.includes(current) ? current : res[0] ?? null);
    });
  }, [dataVersion]);

  const downloadHandle = async () => {
    const items = await NotesStorage.exportData();
    const blob = new Blob([JSON.stringify(items, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const date = new Date().toISOString().replaceAll(':', '-');
    chrome.downloads.download({url, filename: `LiberNote_${date}.json`}, () => URL.revokeObjectURL(url));
  };

  const fileHandler = async (event) => {
    const selectedFile = event.target.files?.[0];
    if (!selectedFile) return;
    try {
      const data = JSON.parse(await selectedFile.text());
      await NotesStorage.importData(data);
      setDataVersion(version => version + 1);
      setStatus('导入完成');
    } catch (error) {
      setStatus(`导入失败：${error.message}`);
    } finally {
      event.target.value = '';
    }
  };

    return (
        <div className="main-content">
          <div className="sider">
            <div className="logo">
              <img src={logo}></img>
            </div>
            <div className="site-content-sider">
              {
                siteList.map((item,index)=>{
                  return <SiderbarButton key={item} active={selectedSite === item} onClick={() => setSelectedSite(item)}>
                    <div className="icon" style={{backgroundImage: `url('https://${item}/favicon.ico')`,backgroundColor:"black"}}></div>
                    <span className="siderbar-button-text"> {item} </span> 
                  </SiderbarButton>
                })
              }
              <div className="backup-actions">
                <button type="button" onClick={downloadHandle}>导出备份</button>
                <label>
                  导入备份
                  <input type="file" accept="application/json" onChange={fileHandler}/>
                </label>
                {status && <p role="status">{status}</p>}
              </div>
            </div>
          </div>
          {selectedSite ? <SiteContent key={`${selectedSite}-${dataVersion}`} site={selectedSite}/> : (
            <div className="empty-state">还没有笔记。打开网页并使用 LiberNote 创建第一条笔记。</div>
          )}
        </div>
    );
}
export default Main;
