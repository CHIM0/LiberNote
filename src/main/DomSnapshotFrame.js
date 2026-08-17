import React, {useEffect, useMemo, useRef, useState} from 'react';
import {createSnapshotDocument, isValidDomSnapshot, normalizeSnapshotDimension} from '../domain/domSnapshot';

function DomSnapshotFrame({snapshot}) {
    const container = useRef(null);
    const [scale, setScale] = useState(1);
    const source = useMemo(() => createSnapshotDocument(snapshot), [snapshot]);
    const width = normalizeSnapshotDimension(snapshot?.width);
    const height = normalizeSnapshotDimension(snapshot?.height);

    useEffect(() => {
        if(!isValidDomSnapshot(snapshot) || !container.current) return;
        const updateScale = () => {
            const availableWidth = container.current?.clientWidth ?? width;
            setScale(Math.min(1, availableWidth / width));
        };
        updateScale();
        const observer = new ResizeObserver(updateScale);
        observer.observe(container.current);
        return () => observer.disconnect();
    }, [snapshot, width]);

    if(!source) return null;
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
