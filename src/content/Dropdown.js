import React, {useState} from 'react';
import "./button-style.scss";
import collapse_arrow from "../static/img/collapse_arrow.png"
function Dropdown(props) {
    const [open,setOpen] = useState(false);
    function triggerHover(state) {
        setOpen(state);
    }
    // TODO 根据items数量变更长度
    return (
    <div className='libernote-dropdown-button'>
        <div className="libernote-dropdown" style={{"height": (open?(45*3+5):42)+"px"}} onMouseEnter={()=>triggerHover(true)} onMouseLeave={()=>triggerHover(false)}>
            <div className='topIcon'>
                <img width="10px" height="10px" src={collapse_arrow}></img>
            </div>
            <div className='dropdown-items' style={{height: (45*3+5)+"px"}}>
                <div className='dropdown-item'></div>
                <div className='dropdown-item'></div>
                <div className='dropdown-item'></div>
                <div className='dropdown-item'></div>
            </div>
        </div>
    </div>)
}
  export default Dropdown;