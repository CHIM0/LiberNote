import {
    isSupportedElementAnchor,
    isSupportedRangeAnchor,
} from '../domain/anchorSchema';

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateBackup(data) {
    if (!isRecord(data)) {
        throw new Error('备份文件必须是 JSON 对象');
    }

    const sites = data.hostnamelist ?? [];
    if (!Array.isArray(sites)) {
        throw new Error('hostnamelist 格式错误');
    }

    for (const hostname of sites) {
        const site = data[hostname];
        if (!isRecord(site) || !Array.isArray(site.pathnamelist)) {
            throw new Error(`站点 ${hostname} 的路径列表格式错误`);
        }

        for (const pathname of site.pathnamelist) {
            const page = data[hostname + pathname];
            if (!isRecord(page) || !Array.isArray(page.notelist)) {
                throw new Error(`页面 ${hostname}${pathname} 的笔记列表格式错误`);
            }

            for (const noteId of page.notelist) {
                const note = data[noteId];
                if (!isRecord(note) || note.noteid !== noteId) {
                    throw new Error(`笔记 ${noteId} 缺失或格式错误`);
                }
                if (!['element', 'range'].includes(note.type)) {
                    throw new Error(`笔记 ${noteId} 的类型无效`);
                }
                if (note.type === 'element' && !isSupportedElementAnchor(note.anchor)) {
                    throw new Error(`笔记 ${noteId} 缺少受支持的元素锚点`);
                }
                if (note.type === 'range' && !isSupportedRangeAnchor(note.rangeAnchor)) {
                    throw new Error(`笔记 ${noteId} 缺少受支持的文本锚点`);
                }
                if ('comment' in note && typeof note.comment !== 'string') {
                    throw new Error(`笔记 ${noteId} 的 comment 格式错误`);
                }
            }
        }
    }

    return data;
}

export { validateBackup };
