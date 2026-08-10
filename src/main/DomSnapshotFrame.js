import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createSnapshotDocument, isValidDomSnapshot} from '../domain/domSnapshot';

function DomSnapshotFrame({snapshot}) {
    const container = useRef(null);
    const [scale, setScale] = useState(1);
    const source = useMemo(() => createSnapshotDocument(snapshot), [snapshot]);

    useEffect(() => {
        if(!isValidDomSnapshot(snapshot) || !container.current) return;
        const updateScale = () => {
            const availableWidth = container.current?.clientWidth ?? snapshot.width;
            setScale(Math.min(1, availableWidth / snapshot.width));
        };
        updateScale();
        const observer = new ResizeObserver(updateScale);
        observer.observe(container.current);
        return () => observer.disconnect();
    }, [snapshot]);

    if(!source) return null;
    const width = Math.max(1, Math.ceil(snapshot.width));
    const height = Math.max(1, Math.ceil(snapshot.height));
    return (
        <div
            className="element-note-dom"
            data-dom-snapshot="true"
            ref={container}
            style={{
                height: `${height * scale}px`,
                backgroundColor:snapshot.contextBackgroundColor ?? undefined,
            }}
        >
            <iframe
                title="保存的网页元素"
                sandbox="allow-same-origin"
                scrolling="no"
                srcDoc={source}
                style={{
                    width: `${width}px`,
                    height: `${height}px`,
                    transform: `scale(${scale})`,
                }}
            />
        </div>
    );
}

export default DomSnapshotFrame;
