import getCssSelector from "./cssGetter";
import { nanoid } from "nanoid";
import { NotesStorage } from '../utils';
import { getStyle, getSolidStyle } from './sticker/colors';
import { mergeAll } from './sticker/geometry';
import { findOffset, createRangeByTextObj } from './sticker/range';
import { saveElementAsPicWhenIdle } from './sticker/screenshot';
import { ElementAnchorService } from '../domain/elementAnchor';
import { RangeAnchorService, captureRangeAnchor } from '../domain/rangeAnchor';
import { captureDomSnapshotWhenIdle } from '../domain/domSnapshot';
import {
    resolveLocalBounds,
    resolveRangeLocalRects,
    unionLocalRects,
} from './sticker/positioning';
import {LIBERNOTE_MARKER_ATTRIBUTE} from '../domain/annotationMarker';
import "./Animation.scss"

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
// Keep the in-SVG marker identical to the element marker rendered by ::after content.
const ELEMENT_MARKER_STROKE_OPACITY = '0.42';
const ELEMENT_MARKER_STROKE_WIDTH_PX = 1.25;
const ELEMENT_MARKER_RADIUS_PX = 12;
const COMMENT_ACCENT_STROKE_WIDTH_PX = 3.5;
const COMMENT_ACCENT_Y_PX = 2.25;
const MARKER_STYLE_NAMES = ['default', 'blue', 'yellow', 'green'];

function markerGradientId(stylename = 'default'){
    return `libernote-marker-gradient-${MARKER_STYLE_NAMES.includes(stylename) ? stylename : 'default'}`;
}

function createMarkerDefs({dataUrl = false} = {}){
    const hash = dataUrl ? '%23' : '#';
    const gradients = MARKER_STYLE_NAMES.map(stylename => {
        const color = getSolidStyle(stylename);
        return `<linearGradient id='${markerGradientId(stylename)}' x1='0' y1='0' x2='1' y2='1'>`
            + `<stop offset='0' stop-color='white' stop-opacity='.38'/>`
            + `<stop offset='.28' stop-color='${color}' stop-opacity='.20'/>`
            + `<stop offset='.72' stop-color='${color}' stop-opacity='.13'/>`
            + `<stop offset='1' stop-color='${color}' stop-opacity='.24'/></linearGradient>`;
    }).join('');
    return {
        markup:`<defs>${gradients}</defs>`,
        fill:stylename => `url(${hash}${markerGradientId(stylename)})`,
    };
}

function getCommentAccentLayout(width){
    if(!Number.isFinite(width)) return null;
    const inset = Math.min(30, Math.max(6, width*0.085));
    const availableWidth = width-(inset*2);
    if(availableWidth < 6) return null;
    return {
        inset,
        width:Math.min(48, Math.max(10, width*0.13), availableWidth),
    };
}

function getSvgMarkerMetrics(svg){
    const matrix = svg.getScreenCTM?.();
    const scaleX = matrix ? Math.hypot(matrix.a, matrix.b) : 1;
    const scaleY = matrix ? Math.hypot(matrix.c, matrix.d) : 1;
    const safeScaleX = Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1;
    const safeScaleY = Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1;
    return {
        scaleX:safeScaleX,
        scaleY:safeScaleY,
        radiusX: ELEMENT_MARKER_RADIUS_PX / safeScaleX,
        radiusY: ELEMENT_MARKER_RADIUS_PX / safeScaleY,
        strokeWidth: ELEMENT_MARKER_STROKE_WIDTH_PX / Math.sqrt(safeScaleX * safeScaleY),
        accentStrokeWidth: COMMENT_ACCENT_STROKE_WIDTH_PX / Math.sqrt(safeScaleX * safeScaleY),
    };
}

class Sticker {
    savecallback = ()=>{};
    constructor(callback, {
        anchorService = new ElementAnchorService(),
        rangeAnchorService = new RangeAnchorService(),
        onNotesChange = ()=>{},
        onMountStateChange = ()=>{},
        noteSetRef = null,
    } = {}) {
        this.lock = false;
        this.cssSelectors = {};
        this.anchorService = anchorService;
        this.rangeAnchorService = rangeAnchorService;
        this.anchorWatches = new Map();
        this.rangeAnchorWatches = new Map();
        this.elementResizeWatches = new Map();
        this.elementNotes = new Map();
        this.rangeNotes = new Map();
        this.mountStates = new Map();
        this.initialMountCheckReady = false;
        this.onNotesChange = onNotesChange;
        this.onMountStateChange = onMountStateChange;
        this.noteSetRef = noteSetRef;
        this.disposed = false;
        this.layoutCache = new Map();
        this.svgMarkers = new Map();
        this.fallbackWarnings = new Set();
        this.layoutRefreshTimer = null;
        this.layoutRefreshRaf = null;
        this.layoutMutationObserver = null;
        this.layoutScrollHandler = null;
        this.layoutPagehideHandler = null;
        this.startLayoutRefresh();
        const notesPromise = noteSetRef
            ? NotesStorage.getPageNotes(noteSetRef.siteKey, window.location.pathname, noteSetRef.setId)
            : NotesStorage.getCurPageNotes();
        notesPromise.then(async(notes) => {
            if(this.disposed) return;
            for(let note of notes){
                if(!note || (note.type !== 'element' && note.type !== 'range')) continue;
                // await this.waitfunction();
                try{
                    if(note.type === 'element'){
                        if(note.anchor){
                            this.watchElementNote(note);
                        }else{
                            this.setNoteMountState(note.noteid, 'missing', 'unsupported-anchor', note);
                        }
                    }else if(note.type === 'range'){
                        if(note.rangeAnchor){
                            this.watchRangeNote(note);
                        }else{
                            this.setNoteMountState(note.noteid, 'missing', 'unsupported-anchor', note);
                        }
                    }
                }catch(_error){
                    this.setNoteMountState(note.noteid, 'missing', 'invalid-anchor', note);
                    // One stale note must not prevent the rest of the page from restoring.
                }
            }
            this.initialMountCheckReady = true;
            callback([]);
            this.savecallback = callback;
            this.emitMountStateChange();
            this.emitNotesChange();
        })
    }
    dispose(){
        if(this.disposed) return;
        this.disposed = true;
        this.closeSticker();
        for(const stop of this.anchorWatches.values()) stop();
        for(const stop of this.rangeAnchorWatches.values()) stop();
        for(const observer of this.elementResizeWatches.values()) observer.disconnect();
        this.anchorWatches.clear();
        this.rangeAnchorWatches.clear();
        this.elementResizeWatches.clear();
        this.elementNotes.clear();
        this.rangeNotes.clear();
        for(const marker of this.svgMarkers.values()) marker.group?.remove();
        this.svgMarkers.clear();
        this.mountStates.clear();
        this.cssSelectors = {};
        this.layoutCache.clear();
        this.stopLayoutRefresh();
        this.anchorService.disconnect?.();
        this.rangeAnchorService.disconnect?.();
        this.savecallback([]);
        this.onNotesChange([]);
        this.onMountStateChange({ready:true,total:0,mounted:0,unmounted:0,unknown:0});
    }
    noteRef(noteid){
        return this.noteSetRef ? {...this.noteSetRef, noteId:noteid} : noteid;
    }
    getMountedNotes(){
        const notes = [];
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            const entry = this.cssSelectors[cssSelector];
            const element = document.querySelector(cssSelector);
            if(element && entry.elementObj){
                notes.push({
                    type:'element',
                    target:element,
                    noteid:entry.elementObj.noteid,
                    comment:entry.elementObj.comment,
                    stylename:entry.elementObj.stylename,
                });
            }
            entry.textObj.forEach(item => {
                try{
                    const range = createRangeByTextObj(item.rangeBuilder);
                    notes.push({
                        type:'range',
                        target:range,
                        noteid:item.noteid,
                        comment:item.comment,
                        stylename:item.stylename,
                    });
                }catch(_error){
                    // The range can be temporarily unavailable while a SPA is replacing its DOM.
                }
            });
        });
        return notes;
    }
    emitNotesChange(){
        this.onNotesChange(this.getMountedNotes());
    }
    isCurrentPageNote(note){
        return Boolean(
            note
            && note.hostname === window.location.hostname
            && note.pathname === window.location.pathname
        );
    }
    setNoteMountState(noteid, state, reason, note = null){
        const previous = this.mountStates.get(noteid);
        if(previous && previous.state === state && (previous.reason ?? null) === (reason ?? null)) return;
        this.mountStates.set(noteid, {state, reason: reason ?? null, note});
        this.emitMountStateChange();
        if(note && this.isCurrentPageNote(note)){
            NotesStorage.setMountState(this.noteRef(noteid), state, reason ?? undefined);
        }
    }
    computeMountSummary(){
        const states = Array.from(this.mountStates.values())
            .filter(entry => !entry.note || this.isCurrentPageNote(entry.note));
        return {
            ready: this.initialMountCheckReady,
            total: states.length,
            mounted: states.filter(item => item.state === 'mounted').length,
            unmounted: states.filter(item => item.state === 'missing' || item.state === 'ambiguous').length,
            unknown: states.filter(item => item.state === 'unknown').length,
        };
    }
    emitMountStateChange(){
        this.onMountStateChange(this.computeMountSummary());
    }
    emitRangeTriggers(){
        if(typeof this.savecallback !== 'function') return;
        const ranges = [];
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            this.cssSelectors[cssSelector].textObj.forEach(item => {
                try{
                    ranges.push({
                        range:createRangeByTextObj(item.rangeBuilder),
                        noteid:item.noteid,
                    });
                }catch(_error){
                    // 暂时不可用的 range 不进入交互区，等待下一次重挂。
                }
            });
        });
        this.savecallback(ranges);
    }
    findRangeSelector(noteid){
        for(const [cssSelector, entry] of Object.entries(this.cssSelectors)){
            if(entry.textObj.some(item => item.noteid === noteid)) return cssSelector;
        }
        return null;
    }
    detachRangeNote(noteid){
        const cssSelector = this.findRangeSelector(noteid);
        if(!cssSelector) return;
        const entry = this.cssSelectors[cssSelector];
        entry.textObj = entry.textObj.filter(item => item.noteid !== noteid);
        if(entry.textObj.length === 0 && !entry.elementObj){
            const style = document.getElementById(cssSelector);
            if(style) style.innerHTML = '';
            delete this.cssSelectors[cssSelector];
        }else{
            const element = document.querySelector(cssSelector);
            if(element){
                const style = this.getStyleElement(element);
                this.setStyleInner(style, element, this.createComplexSvg(element));
            }
        }
        this.emitRangeTriggers();
        this.emitNotesChange();
    }
    watchElementNote(note, {replace = false} = {}){
        const previousNote = this.elementNotes.get(note.noteid) ?? {};
        const currentNote = {...previousNote,...note};
        this.elementNotes.set(note.noteid,currentNote);
        if(!currentNote.anchor) return;
        if(this.anchorWatches.has(note.noteid)){
            if(!replace) return;
            this.anchorWatches.get(note.noteid)();
            this.anchorWatches.delete(note.noteid);
            this.stopElementResizeWatch(note.noteid);
        }
        let boundElement = null;
        const stop = this.anchorService.watch(currentNote.anchor, result => {
            if(result.status === 'resolved'){
                this.setNoteMountState(note.noteid, 'mounted', null, currentNote);
                if(boundElement && boundElement !== result.element){
                    this.stopElementResizeWatch(note.noteid);
                    this.detachElementNote(boundElement, note.noteid);
                }
                if(boundElement !== result.element){
                    boundElement = result.element;
                    const latestNote = this.elementNotes.get(note.noteid) ?? currentNote;
                    this.repaintElement(result.element, note.noteid, latestNote.comment, latestNote.style);
                    this.watchElementSize(result.element, note.noteid);
                }
            }else if(boundElement){
                this.setNoteMountState(note.noteid, result.status, result.reason, currentNote);
                this.stopElementResizeWatch(note.noteid);
                this.detachElementNote(boundElement, note.noteid);
                boundElement = null;
            }else{
                this.setNoteMountState(note.noteid, result.status, result.reason, currentNote);
            }
        });
        this.anchorWatches.set(note.noteid, stop);
    }
    watchRangeNote(note, {replace = false} = {}){
        const previousNote = this.rangeNotes.get(note.noteid) ?? {};
        const currentNote = {...previousNote,...note};
        this.rangeNotes.set(note.noteid,currentNote);
        if(!currentNote.rangeAnchor) return;
        if(this.rangeAnchorWatches.has(note.noteid)){
            if(!replace) return;
            this.rangeAnchorWatches.get(note.noteid)();
            this.rangeAnchorWatches.delete(note.noteid);
        }
        let boundRange = null;
        const stop = this.rangeAnchorService.watch(currentNote.rangeAnchor, result => {
            if(result.status === 'mounted'){
                this.setNoteMountState(note.noteid, 'mounted', null, currentNote);
                if(boundRange && boundRange !== result.range){
                    this.detachRangeNote(note.noteid);
                }
                if(boundRange !== result.range){
                    boundRange = result.range;
                    const latestNote = this.rangeNotes.get(note.noteid) ?? currentNote;
                    this.repaintRange(
                        result.range,
                        note.noteid,
                        latestNote.comment,
                        {
                            startContainer:{
                                cssSelector:getCssSelector(result.range.startContainer.parentElement),
                                offset:findOffset(result.range.startContainer),
                            },
                            startOffset:result.range.startOffset,
                            endContainer:{
                                cssSelector:getCssSelector(result.range.endContainer.parentElement),
                                offset:findOffset(result.range.endContainer),
                            },
                            endOffset:result.range.endOffset,
                        },
                        latestNote.style,
                    );
                    this.emitRangeTriggers();
                }
            }else{
                this.setNoteMountState(note.noteid, result.status, result.reason, currentNote);
                if(boundRange){
                    this.detachRangeNote(note.noteid);
                    boundRange = null;
                }
            }
        });
        this.rangeAnchorWatches.set(note.noteid, stop);
    }
    watchElementSize(element, noteid){
        this.stopElementResizeWatch(noteid);
        const ResizeObserverClass = element.ownerDocument.defaultView?.ResizeObserver;
        if(!ResizeObserverClass) return;
        let previousRect = element.getBoundingClientRect();
        const observer = new ResizeObserverClass(() => {
            const nextRect = element.getBoundingClientRect();
            if(nextRect.width === previousRect.width && nextRect.height === previousRect.height) return;
            previousRect = nextRect;
            const note = this.elementNotes.get(noteid);
            if(!note || !element.isConnected) return;
            this.repaintElement(element, noteid, note.comment, note.style, {animate:false});
        });
        observer.observe(element);
        this.elementResizeWatches.set(noteid, observer);
    }
    stopElementResizeWatch(noteid){
        const observer = this.elementResizeWatches.get(noteid);
        if(observer) observer.disconnect();
        this.elementResizeWatches.delete(noteid);
    }
    startLayoutRefresh(){
        if(typeof window === 'undefined' || this.layoutMutationObserver || this.layoutScrollHandler) return;
        const schedule = () => this.scheduleLayoutRefresh();
        this.layoutScrollHandler = schedule;
        window.addEventListener('scroll', schedule, true);
        window.addEventListener('resize', schedule);
        this.layoutPagehideHandler = () => this.stopLayoutRefresh();
        window.addEventListener('pagehide', this.layoutPagehideHandler, {once: true});
        if(typeof MutationObserver === 'undefined') return;
        this.layoutMutationObserver = new MutationObserver(mutations => {
            for(const mutation of mutations){
                const target = mutation.target;
                if(target?.nodeType !== 1) continue;
                if(target.id === 'libernote-paint-layer' || target.id === 'libernote-interact-layer') continue;
                if(target.hasAttribute?.('data-libernote-snapshot-exclude')) continue;
            }
            schedule();
        });
        if(document.documentElement){
            this.layoutMutationObserver.observe(document.documentElement, {
                childList: true,
                subtree: true,
                attributes: true,
                characterData: true,
                attributeFilter: ['style', 'class'],
            });
        }
    }
    stopLayoutRefresh(){
        if(this.layoutRefreshTimer !== null){
            clearTimeout(this.layoutRefreshTimer);
            this.layoutRefreshTimer = null;
        }
        if(this.layoutRefreshRaf !== null && typeof cancelAnimationFrame === 'function'){
            cancelAnimationFrame(this.layoutRefreshRaf);
            this.layoutRefreshRaf = null;
        }
        if(this.layoutMutationObserver){
            this.layoutMutationObserver.disconnect();
            this.layoutMutationObserver = null;
        }
        if(this.layoutScrollHandler && typeof window !== 'undefined'){
            window.removeEventListener('scroll', this.layoutScrollHandler, true);
            window.removeEventListener('resize', this.layoutScrollHandler);
            this.layoutScrollHandler = null;
        }
        if(this.layoutPagehideHandler && typeof window !== 'undefined'){
            window.removeEventListener('pagehide', this.layoutPagehideHandler);
            this.layoutPagehideHandler = null;
        }
    }
    scheduleLayoutRefresh(){
        if(this.layoutRefreshTimer !== null) return;
        this.layoutRefreshTimer = setTimeout(() => {
            this.layoutRefreshTimer = null;
            if(this.layoutRefreshRaf !== null) return;
            const flush = () => {
                this.layoutRefreshRaf = null;
                this.refreshLayoutCache();
            };
            if(typeof requestAnimationFrame === 'function'){
                this.layoutRefreshRaf = requestAnimationFrame(flush);
            }else{
                flush();
            }
        }, 120);
    }
    boundsEqual(a, b){
        if(!a || !b) return a === b;
        return Math.abs(a.left - b.left) <= 0.5
            && Math.abs(a.top - b.top) <= 0.5
            && Math.abs(a.width - b.width) <= 0.5
            && Math.abs(a.height - b.height) <= 0.5;
    }
    refreshLayoutCache(){
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            const element = document.querySelector(cssSelector);
            if(!element || !element.isConnected) return;
            const entry = this.cssSelectors[cssSelector];
            if(!entry || (!entry.elementObj && (!entry.textObj || entry.textObj.length === 0))) return;
            try{
                const svgContent = this.createComplexSvg(element);
                if(this.isSvgElement(element)){
                    this.updateSvgMarker(element, entry.elementObj);
                }
                const previous = this.layoutCache.get(cssSelector);
                if(!svgContent.bounds && previous) return;
                if(!previous || previous.svg !== svgContent.svg || !this.boundsEqual(previous.bounds, svgContent.bounds)){
                    const style = this.getStyleElement(element);
                    this.setStyleInner(style, element, svgContent, {animate:false});
                }
            }catch(_error){
                // A stale range or SPA replacement can make one note temporarily unavailable.
            }
        });
    }
    warnPositioningFallback(element){
        const cssSelector = getCssSelector(element);
        if(this.fallbackWarnings.has(cssSelector)) return;
        this.fallbackWarnings.add(cssSelector);
        console.warn('[LiberNote] 当前元素布局无法精确换算，标记使用 best-effort 定位。', cssSelector);
    }
    detachElementNote(element, noteid){
        const cssSelector = Object.keys(this.cssSelectors).find(selector => (
            this.cssSelectors[selector].elementObj?.noteid === noteid
        )) ?? getCssSelector(element);
        const entry = this.cssSelectors[cssSelector];
        if(!entry || entry.elementObj?.noteid !== noteid) return;
        this.removeSvgMarker(noteid, element);
        entry.elementObj = null;
        const style = document.getElementById(cssSelector);
        if(style) style.innerHTML = '';
        if(entry.textObj.length === 0) delete this.cssSelectors[cssSelector];
        this.emitNotesChange();
    }
    // range对象才需要nanoID, 若对象已有笔记，返回noteid
    checksticker(element, nanoID){
        if(element instanceof Range){
            let textObjs = this.cssSelectors[getCssSelector(element.startContainer.parentElement)]?.textObj;
            if(textObjs){
                for(let textObj of textObjs){
                    if(textObj.noteid === nanoID){
                        return {
                            noteid:textObj.noteid,
                            comment:textObj.comment,
                            stylename:textObj.stylename,
                        }
                    }
                }
                return {};
            }else{
                return {};
            }
        }else if(element instanceof Element){
            let elementObj = this.cssSelectors[getCssSelector(element)]?.elementObj;
            return elementObj ? {
                noteid:elementObj.noteid,
                comment:elementObj.comment,
                stylename:elementObj.stylename,
            } : {};
        }
    }
    // 关闭当前sticker的样式
    closeSticker(){
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            let style = document.getElementById(cssSelector);
            if(style) style.innerHTML = '';
        })
    }
    changeRangeComment(range,noteid,comment){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let ranges = this.cssSelectors[getCssSelector(startContainerParentElement)].textObj;
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        const note = this.rangeNotes.get(noteid);
        if(note) this.rangeNotes.set(noteid,{...note,comment});
        for(let i = 0; i < ranges.length; ++i){
            if(ranges[i].noteid === noteid){
                this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].comment = comment;
            }
        }
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        const saved = NotesStorage.changeNote(this.noteRef(noteid),{comment:comment})
        this.emitNotesChange();
        return saved;
    }
    changeElementComment(element,noteid,comment){
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj.comment = comment;
        const note = this.elementNotes.get(noteid);
        if(note) this.elementNotes.set(noteid,{...note,comment});
        this.setStyleInner(style, element, this.createComplexSvg(element));
        const saved = NotesStorage.changeNote(this.noteRef(noteid),{comment:comment})
        this.emitNotesChange();
        return saved;
    }
    // 重新绘制笔记
    reloadStick(){
        this.anchorService.refresh();
        this.rangeAnchorService.refresh();
        // 重绘图像
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            try{
                let element = document.querySelector(cssSelector);
                if(!element) return;
                let style = this.getStyleElement(element);
                this.setStyleInner(style, element, this.createComplexSvg(element));
            }catch(_error){
                // 单条失效笔记不阻断整页重绘。
            }
        })
        // 重建range，并提供给editor创建交互区域
        let ranges = [];
        Object.keys(this.cssSelectors).forEach(cssSelector => {
            this.cssSelectors[cssSelector].textObj.forEach(item => {
                try{
                    ranges.push({
                        range:createRangeByTextObj(item.rangeBuilder),
                        noteid: item.noteid
                    });
                }catch(_error){
                    // 等待 range anchor 服务重新挂载。
                }
            })
        })
        this.savecallback(ranges);
        this.emitNotesChange();
    }
    waitfunction(){
        return new Promise((resolve, _)=>{
            setTimeout(()=>{
                resolve();
            }, 1000)
        })
    }

    updateElementRepresentation(element, noteid, patch = {}){
        const anchor = this.anchorService.capture(element);
        const note = this.elementNotes.get(noteid);
        if(note)this.watchElementNote({...note,...patch,anchor},{replace:true});
        const representationUpdate = NotesStorage.changeNote(this.noteRef(noteid),{...patch,anchor});
        this.captureElementRepresentationWhenIdle(element,noteid,representationUpdate);
    }

    captureElementRepresentationWhenIdle(element,noteid,ready = Promise.resolve()){
        Promise.resolve(ready).then(async()=>{
            let domSnapshot = null;
            try{
                domSnapshot = await captureDomSnapshotWhenIdle(element);
            }catch(_error){
                domSnapshot = null;
            }
            if(domSnapshot){
                await NotesStorage.changeNote(this.noteRef(noteid),{domSnapshot,pic:''});
                return;
            }
            await NotesStorage.changeNote(this.noteRef(noteid),{domSnapshot:null});
            const pic = await saveElementAsPicWhenIdle(element);
            await NotesStorage.changeNote(this.noteRef(noteid),{pic});
        }).catch(()=>{});
    }

    async setStyleInner(styleElement, element, svgContent, {animate = true} = {}){
        if(this.isSvgElement(element)){
            styleElement.innerHTML = '';
            this.updateSvgMarker(element, this.cssSelectors[getCssSelector(element)]?.elementObj);
            this.layoutCache.set(getCssSelector(element), {
                svg: svgContent?.svg ?? '',
                bounds: svgContent?.bounds ?? null,
            });
            return true;
        }
        if(svgContent?.bounds){
            let cssSelector = getCssSelector(element);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svgContent.svg}");
                    position: absolute;
                    left: ${svgContent.bounds.left}px;
                    top: ${svgContent.bounds.top}px;
                    width: ${svgContent.bounds.width}px;
                    height: ${svgContent.bounds.height}px;
                    display: block;
                    z-index: 0;
                    pointer-events: none;
                }
            `;
            this.layoutCache.set(getCssSelector(element), {
                svg: svgContent.svg,
                bounds: svgContent.bounds,
            });
            if(animate) this.animateSticker(element);
            return true;
        }
        const applied = this.setFallbackStyleInner(styleElement, element, svgContent);
        if(applied){
            this.layoutCache.set(getCssSelector(element), {
                svg: svgContent.svg,
                bounds: svgContent.bounds,
            });
            if(animate) this.animateSticker(element);
        }
        return applied;
    }

    isSvgElement(element){
        return element?.namespaceURI === SVG_NAMESPACE;
    }

    getContainingSvg(element){
        if(!this.isSvgElement(element)) return null;
        if(element.localName?.toLowerCase() === 'svg') return element;
        return element.ownerSVGElement ?? element.closest?.('svg') ?? null;
    }

    removeSvgMarker(noteid, element = null){
        const marker = this.svgMarkers.get(noteid);
        if(marker && (!element || marker.element === element)){
            marker.group?.remove();
            this.svgMarkers.delete(noteid);
        }
        if(element){
            for(const [key, entry] of this.svgMarkers){
                if(entry.element === element){
                    entry.group?.remove();
                    this.svgMarkers.delete(key);
                }
            }
        }
    }

    svgViewportRect(element, svg){
        const rect = element.getBoundingClientRect();
        if(!rect || rect.width <= 0 || rect.height <= 0) return null;
        const screenMatrix = svg.getScreenCTM?.();
        if(!screenMatrix) return null;
        let inverse;
        try{
            inverse = screenMatrix.inverse();
        }catch(_error){
            return null;
        }
        const transformPoint = (x, y) => {
            const Point = svg.ownerDocument.defaultView?.DOMPoint ?? globalThis.DOMPoint;
            if(typeof Point === 'function') return new Point(x, y).matrixTransform(inverse);
            return {
                x: inverse.a * x + inverse.c * y + inverse.e,
                y: inverse.b * x + inverse.d * y + inverse.f,
            };
        };
        const points = [
            transformPoint(rect.left, rect.top),
            transformPoint(rect.right, rect.top),
            transformPoint(rect.left, rect.bottom),
            transformPoint(rect.right, rect.bottom),
        ];
        const left = Math.min(...points.map(point => point.x));
        const top = Math.min(...points.map(point => point.y));
        const right = Math.max(...points.map(point => point.x));
        const bottom = Math.max(...points.map(point => point.y));
        if(![left, top, right, bottom].every(Number.isFinite)) return null;
        return {left, top, width:right-left, height:bottom-top};
    }

    updateSvgMarker(element, elementObj){
        const noteid = elementObj?.noteid;
        if(!noteid || !this.isSvgElement(element) || !element.isConnected){
            if(noteid) this.removeSvgMarker(noteid, element);
            else {
                for(const [key, marker] of this.svgMarkers){
                    if(marker.element === element){
                        marker.group?.remove();
                        this.svgMarkers.delete(key);
                    }
                }
            }
            return;
        }
        const svg = this.getContainingSvg(element);
        const localRect = svg ? this.svgViewportRect(element, svg) : null;
        if(!svg || !localRect){
            this.removeSvgMarker(noteid, element);
            return;
        }
        let marker = this.svgMarkers.get(noteid);
        if(marker?.element !== element || marker?.svg !== svg || !marker.group?.isConnected){
            if(marker) marker.group?.remove();
            const group = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'g');
            group.setAttribute(LIBERNOTE_MARKER_ATTRIBUTE, 'true');
            group.setAttribute('data-libernote-noteid', noteid);
            group.setAttribute('aria-hidden', 'true');
            group.setAttribute('pointer-events', 'none');
            group.style.cssText = 'display:inline !important;opacity:1 !important;visibility:visible !important;pointer-events:none !important;';
            const defs = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'defs');
            const gradient = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'linearGradient');
            const gradientId = `${markerGradientId(elementObj.stylename)}-${noteid}`;
            gradient.setAttribute('id', gradientId);
            gradient.setAttribute('x1', '0');
            gradient.setAttribute('y1', '0');
            gradient.setAttribute('x2', '1');
            gradient.setAttribute('y2', '1');
            [
                ['0', 'white', '.38'],
                ['.28', getSolidStyle(elementObj.stylename), '.20'],
                ['.72', getSolidStyle(elementObj.stylename), '.13'],
                ['1', getSolidStyle(elementObj.stylename), '.24'],
            ].forEach(([offset, color, opacity]) => {
                const stop = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'stop');
                stop.setAttribute('offset', offset);
                stop.setAttribute('stop-color', color);
                stop.setAttribute('stop-opacity', opacity);
                gradient.appendChild(stop);
            });
            defs.appendChild(gradient);
            group.appendChild(defs);
            const frame = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'rect');
            frame.setAttribute('pointer-events', 'none');
            frame.style.cssText = 'display:inline !important;visibility:visible !important;opacity:1 !important;pointer-events:none !important;';
            group.appendChild(frame);
            svg.appendChild(group);
            marker = {element, svg, group, frame, gradient, gradientId};
            this.svgMarkers.set(noteid, marker);
        }
        const {scaleX, scaleY, radiusX, radiusY, strokeWidth, accentStrokeWidth} = getSvgMarkerMetrics(svg);
        marker.frame.setAttribute('x', String(localRect.left));
        marker.frame.setAttribute('y', String(localRect.top));
        marker.frame.setAttribute('width', String(localRect.width));
        marker.frame.setAttribute('height', String(localRect.height));
        marker.frame.setAttribute('rx', String(radiusX));
        marker.frame.setAttribute('ry', String(radiusY));
        const solidColor = getSolidStyle(elementObj.stylename);
        if(marker.gradient){
            const stops = marker.gradient.querySelectorAll('stop');
            stops.forEach((stop, index) => {
                if(index > 0) stop.setAttribute('stop-color', solidColor);
            });
        }
        marker.frame.setAttribute('fill', `url(#${marker.gradientId})`);
        marker.frame.setAttribute('stroke', getSolidStyle(elementObj.stylename));
        marker.frame.setAttribute('stroke-opacity', ELEMENT_MARKER_STROKE_OPACITY);
        marker.frame.setAttribute('stroke-width', String(strokeWidth));
        marker.frame.style.setProperty('fill', `url(#${marker.gradientId})`, 'important');
        marker.frame.style.setProperty('stroke', getSolidStyle(elementObj.stylename), 'important');
        marker.frame.style.setProperty('stroke-opacity', ELEMENT_MARKER_STROKE_OPACITY, 'important');
        marker.frame.style.setProperty('rx', `${radiusX}px`, 'important');
        marker.frame.style.setProperty('ry', `${radiusY}px`, 'important');
        marker.frame.style.setProperty('stroke-width', `${strokeWidth}px`, 'important');
        const accentLayout = elementObj.comment
            ? getCommentAccentLayout(localRect.width*scaleX)
            : null;
        if(!accentLayout){
            marker.accent?.remove();
            marker.accentHalo?.remove();
            marker.accent = null;
            marker.accentHalo = null;
            return;
        }
        if(!marker.accent){
            marker.accentHalo = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'line');
            marker.accentHalo.setAttribute('data-comment-accent-halo', 'true');
            marker.accentHalo.setAttribute('pointer-events', 'none');
            marker.accentHalo.style.cssText = 'display:inline !important;visibility:visible !important;opacity:1 !important;pointer-events:none !important;';
            marker.group.appendChild(marker.accentHalo);
            marker.accent = svg.ownerDocument.createElementNS(SVG_NAMESPACE, 'line');
            marker.accent.setAttribute('data-comment-accent', 'true');
            marker.accent.setAttribute('pointer-events', 'none');
            marker.accent.style.cssText = 'display:inline !important;visibility:visible !important;opacity:1 !important;pointer-events:none !important;';
            marker.group.appendChild(marker.accent);
        }
        const endX = localRect.left+localRect.width-(accentLayout.inset/scaleX);
        const startX = endX-(accentLayout.width/scaleX);
        const accentY = localRect.top+(COMMENT_ACCENT_Y_PX/scaleY);
        const accentColor = getSolidStyle(elementObj.stylename);
        marker.accentHalo.setAttribute('x1', String(startX));
        marker.accentHalo.setAttribute('y1', String(accentY));
        marker.accentHalo.setAttribute('x2', String(endX));
        marker.accentHalo.setAttribute('y2', String(accentY));
        marker.accentHalo.setAttribute('stroke', 'white');
        marker.accentHalo.setAttribute('stroke-opacity', '.72');
        marker.accentHalo.setAttribute('stroke-width', String(accentStrokeWidth*2.05));
        marker.accentHalo.setAttribute('stroke-linecap', 'round');
        marker.accent.setAttribute('x1', String(startX));
        marker.accent.setAttribute('y1', String(accentY));
        marker.accent.setAttribute('x2', String(endX));
        marker.accent.setAttribute('y2', String(accentY));
        marker.accent.setAttribute('stroke', accentColor);
        marker.accent.setAttribute('stroke-width', String(accentStrokeWidth));
        marker.accent.setAttribute('stroke-linecap', 'round');
        marker.accent.style.setProperty('stroke', accentColor, 'important');
        marker.accent.style.setProperty('stroke-width', `${accentStrokeWidth}px`, 'important');
        marker.accent.style.setProperty('stroke-linecap', 'round', 'important');
    }
    setFallbackStyleInner(styleElement, element, svgContent){
        let {svg,shift} = svgContent;
        let cssSelector = getCssSelector(element);
        let rectShape = element.getBoundingClientRect();
        let display = window.getComputedStyle(element).display;
        if(display==="inline"){
            let target = element;
            while(window.getComputedStyle(target).display !=='block' && window.getComputedStyle(target).display !=='list-item'){
                target = target.parentElement;
            }
            let targetRect = target.getBoundingClientRect();
            styleElement.innerHTML =`
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${rectShape.x - targetRect.x+shift.X}px,${-rectShape.height-3+shift.Y}px);
                    pointer-events: none;
                }
            `;
        }
        if(display==="block"){
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-rectShape.height+paddingBottom+shift.Y}px);
                    pointer-events: none;
                }
            `;
        }
        if(display==="inline-block"){
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingTop = Number(window.getComputedStyle(element).paddingTop.split('px')[0]);
            let lineheight = window.getComputedStyle(element).lineHeight.split('px')[0];
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-paddingTop+shift.Y-lineheight}px);
                    pointer-events: none;
                }
            `;
        }
        if(display==="flex"){
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${paddingBottom+shift.Y}px);
                    pointer-events: none;
                }
            `;
        }
        if(display==="table"){
            return false;
        }
        if(display==="list-item"){
            let paddingLeft = Number(window.getComputedStyle(element).paddingLeft.split('px')[0]);
            let paddingBottom = Number(window.getComputedStyle(element).paddingBottom.split('px')[0]);
            styleElement.innerHTML = `
                ${cssSelector}::after{
                    content: url("${svg}");
                    position: absolute;
                    display: block;
                    z-index: 0;
                    transform: translate(${-paddingLeft+shift.X}px,${-rectShape.height+paddingBottom+shift.Y}px);
                    pointer-events: none;
                }
            `;
        }
        return true;
    }
    animateSticker(element){
        if(typeof element.animate !== 'function') return;
        try{
            element.animate([
                {opacity:0},
                {opacity:1},
            ],{
                duration:150,
                easing:'ease-out',
                pseudoElement:'::after',
            });
        }catch(_error){
            // Older browsers still get the updated note without an entrance animation.
        }
    }
    createComplexSvg(element){
        const local = this.createLocalComplexSvg(element);
        if(local) return local;
        this.warnPositioningFallback(element);
        return this.createFallbackComplexSvg(element);
    }
    createLocalComplexSvg(element){
        const elementBounds = resolveLocalBounds(element);
        if(!elementBounds) return null;
        const cssSelector = getCssSelector(element);
        const textObj = this.cssSelectors[cssSelector]?.textObj ?? [];
        const rangeEntries = [];
        for(let item of textObj){
            try{
                const range = createRangeByTextObj(item.rangeBuilder);
                const localRanges = resolveRangeLocalRects(range, element);
                if(!localRanges?.bounds) return null;
                rangeEntries.push({
                    ...item,
                    range,
                    minrects: mergeAll(localRanges.rects.map(rect => ({
                        x: rect.left,
                        y: rect.top,
                        width: rect.width,
                        height: rect.height,
                    }))),
                    bounds: localRanges.bounds,
                });
            }catch(_error){
                return null;
            }
        }
        const bounds = unionLocalRects([
            elementBounds,
            ...rangeEntries.map(entry => entry.bounds),
        ]);
        if(!bounds) return null;
        const elementObj = this.cssSelectors[cssSelector]?.elementObj;
        let svgs = elementObj
            ? this.createLocalSvgUrl(bounds, elementBounds, elementObj.stylename, elementObj.comment ? true : false)
            : '';
        for(let entry of rangeEntries){
            svgs = svgs + this.createLocalSvgsUrl(bounds, entry.minrects, entry.stylename, entry.comment ? true : false);
        }
        const defs = createMarkerDefs({dataUrl:true});
        const svgUrl = `<svg xmlns='http://www.w3.org/2000/svg' width='${bounds.width}' height='${bounds.height}' fill='black'>${defs.markup}${svgs}</svg>`;
        return {
            svg:"data:image/svg+xml;utf8," + svgUrl,
            bounds,
        };
    }
    createLocalSvgUrl(bounds, elementBounds, stylename="default", hasComment=false){
        const x = elementBounds.left - bounds.left;
        const y = elementBounds.top - bounds.top;
        const commentAccent = this.createCommentAccent(x, y, elementBounds.width, stylename, hasComment);
        const fill = createMarkerDefs({dataUrl:true}).fill(stylename);
        return `<rect width='${elementBounds.width}' height='${elementBounds.height}' x='${x}' y='${y}' fill='${fill}' stroke='${getSolidStyle(stylename)}' stroke-opacity='${ELEMENT_MARKER_STROKE_OPACITY}' stroke-width='${ELEMENT_MARKER_STROKE_WIDTH_PX}' rx='${ELEMENT_MARKER_RADIUS_PX}'/>${commentAccent}`;
    }
    createLocalSvgsUrl(bounds, minrects, stylename="default", hasComment=false){
        const rectsSvg = minrects.reduce((
            (pre,rect) => pre + `<rect x='${rect.x-bounds.left}' y='${rect.y-bounds.top}' width='${rect.width}' height='${rect.height}' fill='${createMarkerDefs({dataUrl:true}).fill(stylename)}' stroke='${getSolidStyle(stylename)}' stroke-opacity='.18' stroke-width='.7' rx='6'></rect>`
        ),'')
        const accentRect = minrects.reduce((topmost, rect) => (
            rect.y < topmost.y || (rect.y === topmost.y && rect.x > topmost.x) ? rect : topmost
        ));
        const commentAccent = this.createCommentAccent(
            accentRect.x-bounds.left,
            accentRect.y-bounds.top,
            accentRect.width,
            stylename,
            hasComment,
        );
        return `<g>${rectsSvg}${commentAccent}</g>`;
    }
    createFallbackComplexSvg(element){
        let dataHeader = "data:image/svg+xml;utf8,";
        let cssSelector = getCssSelector(element);
        let elementObj = this.cssSelectors[cssSelector]?.elementObj; // {}
        let textObj = this.cssSelectors[cssSelector]?.textObj; // []
        let lefter = element.getBoundingClientRect().left;
        let righter = element.getBoundingClientRect().right;
        let topper = element.getBoundingClientRect().top;
        let bottomer = element.getBoundingClientRect().bottom;
        let ranges = [];
        for(let item of textObj){
            let range = createRangeByTextObj(item.rangeBuilder);
            ranges.push({range:range, stylename:item.stylename, comment:item.comment});
            let shape = range.getBoundingClientRect();
            if(shape.top<topper){
                topper = shape.top
            }
            if(shape.bottom>bottomer){
                bottomer = shape.bottom;
            }
            if(shape.left<lefter){
                lefter = shape.left;
            }
            if(shape.right>righter){
                righter = shape.right;
            }
        }
        let maxWidth = righter - lefter;
        let maxHeight = bottomer - topper;
        let shift = {
            X:lefter-element.getBoundingClientRect().left,
            Y:topper-element.getBoundingClientRect().top
        }
        let svgs = elementObj?this.createSvgUrl(shift, element,elementObj.stylename, elementObj.comment?true:false):'';
        for(let range of ranges){
            svgs = svgs + this.createSvgsUrl(shift, range.range, element,range.stylename, range.comment?true:false);
        }
        const defs = createMarkerDefs({dataUrl:true});
        let svgUrl = `<svg xmlns='http://www.w3.org/2000/svg' width='${maxWidth}' height='${maxHeight}' fill='black'>${defs.markup}${svgs}</svg>`;
        return {
            svg:dataHeader + svgUrl,
            shift:shift
        }
    }
    createSvgUrl(shift, element, stylename="default", hasComment=false){
        let shape = element.getBoundingClientRect();
        const x = 0-shift.X;
        const y = 0-shift.Y;
        const commentAccent = this.createCommentAccent(x, y, shape.width, stylename, hasComment);
        const fill = createMarkerDefs({dataUrl:true}).fill(stylename);
        let svgUrl = `<rect width='${shape.width}' height='${shape.height}' x='${x}' y='${y}' fill='${fill}' stroke='${getSolidStyle(stylename)}' stroke-opacity='${ELEMENT_MARKER_STROKE_OPACITY}' stroke-width='${ELEMENT_MARKER_STROKE_WIDTH_PX}' rx='${ELEMENT_MARKER_RADIUS_PX}'/>${commentAccent}`;
        return svgUrl;
    }
    createCommentAccent(x, y, width, stylename="default", hasComment=false){
        const layout = hasComment ? getCommentAccentLayout(width) : null;
        if(!layout) return '';
        const endX = x+width-layout.inset;
        const startX = endX-layout.width;
        const accentY = y+COMMENT_ACCENT_Y_PX;
        const color = getSolidStyle(stylename);
        return `<line data-comment-accent-halo='true' x1='${startX}' y1='${accentY}' x2='${endX}' y2='${accentY}' stroke='white' stroke-opacity='.72' stroke-width='${COMMENT_ACCENT_STROKE_WIDTH_PX*2.05}' stroke-linecap='round'/><line data-comment-accent='true' x1='${startX}' y1='${accentY}' x2='${endX}' y2='${accentY}' stroke='${color}' stroke-width='${COMMENT_ACCENT_STROKE_WIDTH_PX}' stroke-linecap='round'/>`;
    }
    // 创建文本框svg
    createSvgsUrl(shift, range, mounted, stylename="default", hasComment=false){
        let shape = mounted.getBoundingClientRect();
        let rects = range.getClientRects();
        let rangeShape = range.getBoundingClientRect();
        let parentRect = mounted.getBoundingClientRect();
        let array = [...rects];
        let minrects = mergeAll(array);
        let rectsSvg = Array.prototype.reduce.call(minrects,(
            (pre,element) => pre + `<rect x='${element.x-shape.x-shift.X}' y='${element.y-shape.y-shift.Y}' width='${element.width}' height='${element.height}' fill='${createMarkerDefs({dataUrl:true}).fill(stylename)}' stroke='${getSolidStyle(stylename)}' stroke-opacity='.18' stroke-width='.7' rx='6'></rect>`
        ),'')
        const accentRect = minrects.reduce((topmost, rect) => (
            rect.y < topmost.y || (rect.y === topmost.y && rect.x > topmost.x) ? rect : topmost
        ));
        const commentAccent = this.createCommentAccent(
            accentRect.x-shape.x-shift.X,
            accentRect.y-shape.y-shift.Y,
            accentRect.width,
            stylename,
            hasComment,
        );
        return `<g>${rectsSvg}${commentAccent}</g>`;
    }
    stickElement(element, stylename="default"){
        // 创建新的nanoid
        let nanoID = nanoid(10);
        const anchor = this.anchorService.capture(element);
        const page = {
            pathname: window.location.pathname,
            hostname: window.location.hostname,
            href: window.location.href,
        };
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj = {
            stylename:stylename,
            noteid: nanoID,
            comment: '',
        };
        this.setStyleInner(style, element, this.createComplexSvg(element));
        this.emitNotesChange();
        const noteCreated = NotesStorage.addElementNote(element, '', nanoID, stylename, '', {
            anchor,
            page,
            mountState: 'mounted',
            setId:this.noteSetRef?.setId,
        });
        this.captureElementRepresentationWhenIdle(element,nanoID,noteCreated);
        this.watchElementNote({
            type: 'element',
            noteid: nanoID,
            style: stylename,
            comment: '',
            anchor,
            hostname: window.location.hostname,
            pathname: window.location.pathname,
        });
        return nanoID;
    }
    repaintElement(element, noteid, comment,stylename="default", {animate = true} = {}){
        let style = this.getStyleElement(element)
        this.cssSelectors[getCssSelector(element)].elementObj = {
            stylename:stylename,
            noteid: noteid,
            comment: comment,
        }
        this.setStyleInner(style, element, this.createComplexSvg(element), {animate});
        this.emitNotesChange();
    }
    refreshElement(element, noteid, {comment,stylename}){
        let style = this.getStyleElement(element)
        let elementObj = this.cssSelectors[getCssSelector(element)]?.elementObj;
        let prestylename;
        if(elementObj){
            prestylename = elementObj.stylename;
            elementObj.stylename = stylename?stylename:elementObj.stylename;
            elementObj.noteid = noteid?noteid:elementObj.noteid;
            elementObj.comment = comment?comment:elementObj.comment;
        }
        this.setStyleInner(style, element, this.createComplexSvg(element));
        // 改变颜色需要重新生成pic
        if(stylename!==prestylename){
            this.updateElementRepresentation(element,noteid,{comment:comment,style:stylename});
        }
        this.emitNotesChange();
    }
    refreshRange(range, noteid,{comment,stylename}){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        let ranges = this.cssSelectors[getCssSelector(startContainerParentElement)].textObj;
        let elementObj = this.cssSelectors[getCssSelector(startContainerParentElement)].elementObj;
        const note = this.rangeNotes.get(noteid);
        if(note){
            this.rangeNotes.set(noteid,{
                ...note,
                ...(comment !== undefined ? {comment} : {}),
                ...(stylename !== undefined ? {style: stylename} : {}),
            });
        }
        for(let i = 0; i < ranges.length; ++i){
            if(ranges[i].noteid === noteid){
                if(comment)this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].comment = comment;
                if(stylename)this.cssSelectors[getCssSelector(startContainerParentElement)].textObj[i].stylename = stylename;
            }
        }
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        NotesStorage.changeNote(this.noteRef(noteid),{comment:comment,style:stylename})
        // 改变range内容需要重新生成pic（如果有element元素的话）
        if(elementObj?.noteid)this.updateElementRepresentation(startContainerParentElement,elementObj.noteid);
        this.emitNotesChange();
    }
    removeElement(element){
        let cssSelector = getCssSelector(element);
        let style = this.getStyleElement(element)
        let noteid = this.cssSelectors[cssSelector].elementObj.noteid;
        this.removeSvgMarker(noteid, element);
        this.cssSelectors[cssSelector].elementObj = null;
        this.setStyleInner(style, element, this.createComplexSvg(element));
        const stop = this.anchorWatches.get(noteid);
        if(stop) stop();
        this.anchorWatches.delete(noteid);
        this.stopElementResizeWatch(noteid);
        this.elementNotes.delete(noteid);
        this.mountStates.delete(noteid);
        NotesStorage.deleteNote(this.noteRef(noteid));
        this.emitMountStateChange();
        this.emitNotesChange();
    }
    stickRange(range, stylename="default"){
        let nanoID = nanoid(10);
        const rangeAnchor = captureRangeAnchor(range);
        const note = {
            type: 'range',
            noteid: nanoID,
            style: stylename,
            comment: '',
            rangeAnchor,
            hostname: window.location.hostname,
            pathname: window.location.pathname,
        };
        NotesStorage.addRangeNote(range, nanoID, stylename, '', {
            rangeAnchor,
            mountState: 'mounted',
            setId:this.noteSetRef?.setId,
        });
        this.watchRangeNote(note);
        const startContainerParentElement = range.startContainer.parentElement;
        const elementObj = startContainerParentElement
            ? this.cssSelectors[getCssSelector(startContainerParentElement)]?.elementObj
            : null;
        // 若有elementObj则更新element笔记
        if(elementObj){
            this.updateElementRepresentation(startContainerParentElement,elementObj.noteid);
        }
        this.emitNotesChange();
        return nanoID;
    };
    repaintRange(range, noteid, comment, rangeBuilder, stylename="default"){
        let startContainerParentElement = range.startContainer.parentElement; 
        let style = this.getStyleElement(startContainerParentElement)
        const cssSelector = getCssSelector(startContainerParentElement);
        this.cssSelectors[cssSelector].textObj = this.cssSelectors[cssSelector].textObj.filter(item => item.noteid !== noteid);
        this.cssSelectors[cssSelector].textObj.push({
            range:range,
            stylename: stylename,
            noteid: noteid,
            comment: comment,
            rangeBuilder: rangeBuilder,
        });
        this.setStyleInner(style, startContainerParentElement, this.createComplexSvg(startContainerParentElement));
        this.emitNotesChange();
    }
    removeRange(range, noteid){
        const stop = this.rangeAnchorWatches.get(noteid);
        if(stop) stop();
        this.rangeAnchorWatches.delete(noteid);
        this.rangeNotes.delete(noteid);
        this.mountStates.delete(noteid);
        this.detachRangeNote(noteid);
        NotesStorage.deleteNote(this.noteRef(noteid));
        this.emitMountStateChange();
        const startContainerParentElement = range?.startContainer?.parentElement;
        const elementObj = startContainerParentElement
            ? this.cssSelectors[getCssSelector(startContainerParentElement)]?.elementObj
            : null;
        if(elementObj){
            this.updateElementRepresentation(startContainerParentElement,elementObj.noteid);
        }
        this.emitNotesChange();
    }
    getStyleElement(element) {
        let ID = getCssSelector(element);
        let res = document.getElementById(ID);
        if (res){
            res.setAttribute('data-libernote-snapshot-exclude','');
            if(!this.cssSelectors[ID]){
                this.cssSelectors[ID] = {
                    elementObj: null,
                    textObj:[]
                }
            }
            // 修改旧样式
            return res;
        }else{
            // 创建新样式
            let style = document.createElement('style');
            style.id = ID;
            style.setAttribute('data-libernote-snapshot-exclude','');
            this.cssSelectors[ID] = {
                elementObj: null,
                textObj:[]
            }
            document.head.appendChild(style);
            return style;
        }
    }
}
export {Sticker}
