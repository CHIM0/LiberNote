// 检查网页有多少元素，以及其中多少元素使用了带内容的 after、before 伪类样式。
function pseudoTest(){
    var elements = document.querySelectorAll('*');
    var count = 0;
    var afterCount = 0;
    var beforeCount = 0;
    var afterBeforeCount = 0;
    for(var i=0;i<elements.length;i++){
        let haveAfter = window.getComputedStyle(elements[i],'::after').getPropertyValue('content') != 'none'
        let haveBefore = window.getComputedStyle(elements[i],'::before').getPropertyValue('content') != 'none'
        if(haveAfter || haveBefore) count++;
        if(haveAfter && haveBefore) afterBeforeCount++;
        if(haveAfter) afterCount++;
        if(haveBefore) beforeCount++;
    }
    var result = `total:${elements.length},pseudo:${count},after:${afterCount},before:${beforeCount},afterBefore:${afterBeforeCount}`;
    console.log(result);
}

// 删除网页中所有 fixed 定位元素。
function deleteFixed(){
    var elements = document.querySelectorAll('*');
    for(var i=0;i<elements.length;i++){
        if(window.getComputedStyle(elements[i]).getPropertyValue('position') == 'fixed'){
            elements[i].style.display = 'none';
        }
    }
}

export { pseudoTest, deleteFixed };
