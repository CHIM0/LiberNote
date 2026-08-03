import React from "react";
import * as ReactDOMClient from "react-dom/client";
import Popup from "./Popup";
import "./button.scss"
import "./style.scss"
const container = document.getElementById("root");
const root = ReactDOMClient.createRoot(container);
root.render(<Popup />);


