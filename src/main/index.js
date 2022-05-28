import React from "react";
import * as ReactDOMClient from "react-dom/client";
import Main from "./Main";
import {
    HashRouter,
    Routes,
    Route,
} from "react-router-dom";
import {get} from "../chrome"
import SiteContent from "./SiteContent";
import PathContent from "./PathContent";
const container = document.getElementById("root");
const root = ReactDOMClient.createRoot(container);
root.render(
    <HashRouter>
        <Routes>
            <Route path="/" element={<Main />}>
                <Route index element={<SiteContent/>}></Route>
                <Route path="notes">
                    <Route path=":site" element={<SiteContent />}>
                        <Route index element={<PathContent/>}></Route>
                        <Route path=":path" element={<PathContent />}></Route>
                    </Route>
                </Route>
                <Route
                    path="*"
                    element={<SiteContent/>}
                />
            </Route>
        </Routes>
    </HashRouter>
  );
// get('https://reactjs.org/').then(res=>{console.log('https://reactjs.org/',res)})