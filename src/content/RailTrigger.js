import React from 'react';
import {CaretDown, CaretUp} from '@phosphor-icons/react';

const SURFACE_WIDTH = 190;
const SURFACE_HEIGHT = 82;
const TOOLBAR_TOP = 24;
const TOOLBAR_BOTTOM = 82;
const toolbarPath = [
    `M 20 ${TOOLBAR_TOP}`,
    'H 118',
    'C 131 24 131 9 144 9',
    'C 157 9 157 24 170 24',
    `Q 190 ${TOOLBAR_TOP} 190 44`,
    `V 62 Q 190 ${TOOLBAR_BOTTOM} 170 ${TOOLBAR_BOTTOM}`,
    `H 20 Q 0 ${TOOLBAR_BOTTOM} 0 62`,
    `V 44 Q 0 ${TOOLBAR_TOP} 20 ${TOOLBAR_TOP}`,
    'Z',
].join(' ');

function RailTrigger({expanded = false, onToggle = () => {}}) {
    return <>
        <svg
            className="libernote-editor-liquid-surface"
            viewBox={`0 0 ${SURFACE_WIDTH} ${SURFACE_HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            data-rail-trigger-model="toolbar-edge-static-bump"
        >
            <defs>
                <linearGradient id="libernote-toolbar-liquid-gradient" x1="0" y1="0" x2="1" y2="1">
                    <stop className="libernote-toolbar-liquid-start" offset="0%" />
                    <stop className="libernote-toolbar-liquid-end" offset="100%" />
                </linearGradient>
            </defs>
            <path className="libernote-toolbar-liquid-fill" d={toolbarPath} />
            <path className="libernote-toolbar-liquid-highlight" d={toolbarPath} />
        </svg>
        <button
            type="button"
            className={`libernote-note-rail-trigger${expanded ? ' libernote-note-rail-trigger-expanded' : ''}`}
            aria-label={expanded ? '收起笔记位置轨道' : '展开笔记位置轨道'}
            aria-expanded={expanded}
            onClick={onToggle}
        >
            {expanded ? <CaretDown size={14} weight="bold" /> : <CaretUp size={14} weight="bold" />}
        </button>
    </>;
}

export default RailTrigger;
