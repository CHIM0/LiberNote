import React, {Component} from "react";
import "./sidebarbutton.scss";
import {NavLink} from "react-router-dom";
function SiderbarButton({name, path, onClick, children}) {
    return (
            <NavLink className="sidebar-button" style={({ isActive }) => {
              return {
                background: isActive? "#E8E8E8" : "",
                boxShadow: isActive? "0px 0px 0px 2px #000000": "",
                // color: isActive? "#000000" : "#000000",
              };
            }}
            to={`${path}`}>
                {children}                
            </NavLink>

    ) 
}

export default SiderbarButton;