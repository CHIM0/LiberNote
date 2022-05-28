// TODO 待优化 目前为最简易版本 获取html元素全局唯一的css选择器
const getCssSelector = (el) => {
    let path = [], parent;
    while (parent = el.parentNode) {
      let tag = el.tagName, siblings;
      path.unshift(
        el.id ? `#${el.id}` : (
          siblings = parent.children,
          [].filter.call(siblings, sibling => sibling.tagName === tag).length === 1 ? tag :
          `${tag}:nth-child(${1+[].indexOf.call(siblings, el)})`
        )
      );
      el = parent;
    };
    return `${path.join(' > ')}`;
  };
export default getCssSelector;