import React from "react";
import * as ReactDOMClient from "react-dom/client";
import Options from "./Options";
import "./style.scss";
const container = document.getElementById("root");
const root = ReactDOMClient.createRoot(container);
root.render(<Options />);
