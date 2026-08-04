function getStyle(stylename){
    switch(stylename){
        case 'blue':
            return "rgba(111,125,255,0.15)";
        case 'yellow':
            return "rgba(244,216,61,0.20)";
        case 'green':
            return "rgba(101,216,102,0.18)";
        case 'default':
            return "rgba(255,124,112,0.18)";
    }
    return 'rgba(255,124,112,0.18)';
}

function getSolidStyle(stylename){
    switch(stylename){
        case 'blue':
            return "rgb(111,125,255)";
        case 'yellow':
            return "rgb(244,216,61)";
        case 'green':
            return "rgb(101,216,102)";
        case 'default':
            return "rgb(255,124,112)";
    }
    return "rgb(255,124,112)";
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

export { getStyle, getSolidStyle, getBackGroundColor };
