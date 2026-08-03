import React from "react";
import eventBus from "./eventBus";
let filters = new Set();
eventBus.addListener('add-filter',({filter})=>{
    filters.add(filter);
})
function Filters() {
    return (<def>
        {filters}
    </def>)
}
export default Filters;