import React from "react";
import "./sidebarbutton.scss";
function SiderbarButton({active = false, onClick, children}) {
    return (
        <button
            type="button"
            className="sidebar-button"
            aria-pressed={active}
            onClick={onClick}
        >
            {children}
        </button>
    );
}
export default SiderbarButton;
