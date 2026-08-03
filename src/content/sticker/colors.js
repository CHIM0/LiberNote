function getStyle(stylename){
    switch(stylename){
        case 'blue':
            return "rgba(111,125,255,0.15)";
        case 'yellow':
            return "rgba(245,245,87,0.25)";
        case 'green':
            return "rgba(115,237,95,0.25)";
        case 'default':
            return "rgba(255,171,171,0.25)";
    }
    return 'rgba(255,171,171,0.25)';
}

function getBackGroundColor(element){
    let cur = element;
    let backgroundColor = window.getComputedStyle(cur).backgroundColor;
    while(backgroundColor == 'rgba(0, 0, 0, 0)' || backgroundColor == 'transparent' || cur?.tagName === 'IMG'){
        if(cur.parentElement == null) break;
        else{
            cur = cur.parentElement;
            backgroundColor = window.getComputedStyle(cur).backgroundColor;
        }
    }
    return backgroundColor?backgroundColor:'white';
}

export { getStyle, getBackGroundColor };
