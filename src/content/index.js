import React from "react";
import * as ReactDOMClient from "react-dom/client";
import "./style.scss";
import Filters from "./Filters";
import TextSelector from "./TextSelector";
import ElementSelector from "./ElementSelector";
import Editor from "./Editor";
import eventBus from "./eventBus";
// 主过程
async function loadLibernote(){
    await registeCSSpaintWorklet();
    
    let libernotePaintLayerRootElement = createSVGRoot();
    let libernoteInteractLayerRootElement = createDIVRoot();
    let paintLayerRoot = ReactDOMClient.createRoot(libernotePaintLayerRootElement);
    let interactLayerRoot = ReactDOMClient.createRoot(libernoteInteractLayerRootElement);
    //事件接受
    // eventBus.addListener('maskElementSelector', ({state})=>{
    //     if(state){
    //         // 屏蔽指针
    //     }else{
    //         // 允许指针选择
    //     }
    // });
    paintLayerRoot.render(<>
        <Filters />
        <ElementSelector/>
        <TextSelector/>
    </>);
    interactLayerRoot.render(<>
        <Editor />
    </>);
}
// 创建svg元素作为绘图层的root
function createSVGRoot(){
    let libernotePaintLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    libernotePaintLayer.setAttribute('id','libernote-paint-layer');
    libernotePaintLayer.setAttribute('fill','none');
    libernotePaintLayer.setAttribute('xmlns','http://www.w3.org/2000/svg');
    document.body.appendChild(libernotePaintLayer);
    return libernotePaintLayer;
}
// 创建DIV元素作为交互层的root
/**
 * 创建交互层的根元素
 * @returns {HTMLDivElement} 交互层的根DIV元素
 */
function createDIVRoot(){
    let libernoteInteractLayer = document.createElement('div');
    libernoteInteractLayer.setAttribute('id','libernote-interact-layer');
    document.body.appendChild(libernoteInteractLayer);
    return libernoteInteractLayer;
}

// 注册csspaintworklet, 用于绘制圆滑圆角
function registeCSSpaintWorklet(){
    console.log('registe!');
    let url = chrome.runtime.getURL('smooth-corners.js');
    console.log(url);
    return CSS.paintWorklet.addModule(url);
}
loadLibernote();