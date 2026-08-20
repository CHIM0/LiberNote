import React from 'react';
import SvgLiquidRect from './SvgLiquidRect.js';
import SafariWebGLLiquidRect from './liquid/SafariWebGLLiquidRect.js';
import {useSafariLiquidService} from './liquid/context.js';

/**
 * Keep the established SVG implementation available for every non-Safari
 * rendering environment. Safari roots provide a service through context and
 * switch only the preselection surface to the shared WebGL canvas.
 */
export default function Rect(props) {
    const service = useSafariLiquidService();
    return service
        ? React.createElement(SafariWebGLLiquidRect, props)
        : React.createElement(SvgLiquidRect, props);
}
