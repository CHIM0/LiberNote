import type { NoteAnchor, TextPoint } from '../domain/note';

function escapeCss(value: string): string {
  return CSS.escape(value);
}

export function selectorFor(element: Element): string {
  if (element.id) return `#${escapeCss(element.id)}`;

  const parts: string[] = [];
  let current: Element = element;
  while (current !== document.documentElement) {
    const tag = current.tagName.toLowerCase();
    const parentElement: Element | null = current.parentElement;
    if (parentElement === null) {
      parts.unshift(tag);
      break;
    }
    const currentTag = current.tagName;
    const siblings = Array.from(parentElement.children).filter(
      (candidate: Element) => candidate.tagName === currentTag,
    );
    const index = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}:nth-of-type(${index})`);
    current = parentElement;
  }
  return `html > ${parts.join(' > ')}`;
}

function textPoint(node: Node, offset: number): TextPoint {
  const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);
  if (element === null) throw new Error('Text selection is detached from the document');
  const textNodeIndex = Array.from(element.childNodes).findIndex((candidate) => candidate === node);
  if (textNodeIndex < 0) throw new Error('Text selection cannot be serialized');
  return { selector: selectorFor(element), textNodeIndex, offset };
}

export function captureElementAnchor(element: Element): NoteAnchor {
  return { kind: 'element', selector: selectorFor(element) };
}

export function captureRangeAnchor(range: Range): NoteAnchor {
  const quote = range.toString();
  if (quote.trim().length === 0) throw new Error('Select some text before creating a note');
  return {
    kind: 'range',
    start: textPoint(range.startContainer, range.startOffset),
    end: textPoint(range.endContainer, range.endOffset),
    quote,
  };
}

function resolveTextPoint(point: TextPoint): { node: Node; offset: number } | null {
  const element = document.querySelector(point.selector);
  const node = element?.childNodes.item(point.textNodeIndex) ?? null;
  if (node === null || point.offset > (node.textContent?.length ?? 0)) return null;
  return { node, offset: point.offset };
}

export function resolveAnchor(anchor: NoteAnchor): Element | Range | null {
  if (anchor.kind === 'element') return document.querySelector(anchor.selector);
  const start = resolveTextPoint(anchor.start);
  const end = resolveTextPoint(anchor.end);
  if (start === null || end === null) return null;
  try {
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range.toString() === anchor.quote ? range : null;
  } catch {
    return null;
  }
}
