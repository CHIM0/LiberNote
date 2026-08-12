// TODO 待优化 目前为最简易版本 获取html元素全局唯一的css选择器
import {isLiberNoteMarker} from '../domain/annotationMarker';

function getCssSelector(el){
  let path = [], parent;
  while (parent = el.parentNode) {
    let tag = el.tagName, siblings;
    const elementSiblings = Array.from(parent.children).filter(sibling => !isLiberNoteMarker(sibling));
    path.unshift(
      el.id ? `#${el.id}` : (
        siblings = elementSiblings,
        [].filter.call(siblings, sibling => sibling.tagName === tag).length === 1 ? tag :
        `${tag}:nth-child(${1+siblings.indexOf(el)})`
      )
    );
    el = parent;
  };
  return `${path.join(' > ')}`;
};

export default getCssSelector;
