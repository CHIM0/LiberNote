import React from "react";
import * as ReactDOMClient from "react-dom/client";
import "./style.scss";
import Filters from "./Filters";
import TextSelector from "./TextSelector";
import ElementSelector from "./ElementSelector";
import Editor from "./Editor";
import eventBus from "./eventBus";
import {installAgentCaptureListener} from './agentCapture';
import {
    isSafari as compileTimeIsSafari,
    target as compileTimeTarget,
} from '../platform/capabilities.js';
import {detectSafariRenderingEnvironment} from './liquid/runtime.js';
import {createSafariLiquidService} from './liquid/SafariLiquidService.js';
import {SafariLiquidProvider} from './liquid/context.js';
import {createLiquidCanvasRoot} from './liquid/layer.js';

const CONTENT_RUNTIME_KEY = '__libernoteContentRuntime';
// 主过程
export function loadLibernote({documentRef = globalThis.document, windowRef = globalThis.window} = {}){
    if(!documentRef?.body) return null;
    if(documentRef.body[CONTENT_RUNTIME_KEY]) return documentRef.body[CONTENT_RUNTIME_KEY];
    let libernotePaintLayerRootElement = createSVGRoot(documentRef);
    let safariRendering = detectSafariRenderingEnvironment({
        compileTimeSafari:compileTimeIsSafari,
        navigatorRef:windowRef?.navigator ?? documentRef.defaultView?.navigator,
    });
    let liquidCanvas = safariRendering
        ? createLiquidCanvasRoot(documentRef, libernotePaintLayerRootElement)
        : null;
    let liquidService = safariRendering
        ? createSafariLiquidService({
            canvas:liquidCanvas,
            windowRef,
            removeCanvasOnDestroy:true,
        })
        : null;
    let libernoteInteractLayerRootElement = createDIVRoot(documentRef);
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
    const selectors = <>
        <Filters />
        <ElementSelector/>
        <TextSelector/>
    </>;
    paintLayerRoot.render(liquidService
        ? <SafariLiquidProvider service={liquidService}>{selectors}</SafariLiquidProvider>
        : selectors);
    interactLayerRoot.render(<>
        <Editor />
    </>);
    const runtime = {
        paintLayerRoot,
        interactLayerRoot,
        liquidService,
        liquidCanvas,
        teardown(){
            paintLayerRoot.unmount();
            interactLayerRoot.unmount();
            liquidService?.destroy();
            libernotePaintLayerRootElement.remove();
            libernoteInteractLayerRootElement.remove();
            if(documentRef.body[CONTENT_RUNTIME_KEY] === runtime){
                delete documentRef.body[CONTENT_RUNTIME_KEY];
            }
        },
    };
    documentRef.body[CONTENT_RUNTIME_KEY] = runtime;
    return runtime;
}
// 创建svg元素作为绘图层的root
export function createSVGRoot(documentRef = globalThis.document){
    let libernotePaintLayer = documentRef.createElementNS('http://www.w3.org/2000/svg', 'svg');
    libernotePaintLayer.setAttribute('id','libernote-paint-layer');
    libernotePaintLayer.setAttribute('fill','none');
    libernotePaintLayer.setAttribute('xmlns','http://www.w3.org/2000/svg');
    documentRef.body.appendChild(libernotePaintLayer);
    return libernotePaintLayer;
}
// 创建DIV元素作为交互层的root
/**
 * 创建交互层的根元素
 * @returns {HTMLDivElement} 交互层的根DIV元素
 */
export function createDIVRoot(
    documentRef = globalThis.document,
    platformTarget = compileTimeTarget,
){
    let libernoteInteractLayer = documentRef.createElement('div');
    libernoteInteractLayer.setAttribute('id','libernote-interact-layer');
    libernoteInteractLayer.setAttribute('data-libernote-platform', platformTarget);
    documentRef.body.appendChild(libernoteInteractLayer);
    return libernoteInteractLayer;
}

if(typeof document !== 'undefined'){
    loadLibernote();
    installAgentCaptureListener();
}
