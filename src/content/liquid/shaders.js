// WebGL2 / GLSL ES 3.00 only. The fragment shader builds the complete liquid
// silhouette analytically, so the renderer never needs an off-screen texture
// or a filter pass.
export const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform vec2 uViewportOrigin;
uniform float uDpr;
uniform vec4 uRect;
uniform float uCornerRadius;
uniform vec4 uPointer;
uniform vec4 uAnchorBulge;
uniform vec4 uNeck;
uniform vec4 uDroplet;
uniform vec4 uCarry;
uniform vec4 uSurfaceColor;
uniform vec4 uGlowColor;
uniform vec2 uOpacityFade;

out vec4 outColor;

float sdRoundedBox(vec2 p, vec2 center, vec2 halfSize, float radius) {
    vec2 q = abs(p - center) - halfSize + radius;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - radius;
}

float sdEllipseApprox(vec2 p, vec2 center, vec2 axes, vec2 direction) {
    vec2 tangent = vec2(-direction.y, direction.x);
    vec2 local = vec2(dot(p - center, direction), dot(p - center, tangent));
    vec2 safeAxes = max(axes, vec2(0.001));
    float normalized = length(local / safeAxes) - 1.0;
    return normalized * min(safeAxes.x, safeAxes.y);
}

float sdTaperedCapsule(vec2 p, vec2 a, vec2 b, float ra, float rb) {
    vec2 ba = b - a;
    float denom = max(dot(ba, ba), 0.0001);
    float h = clamp(dot(p - a, ba) / denom, 0.0, 1.0);
    return length(p - mix(a, b, h)) - mix(ra, rb, h);
}

float smoothUnion(float a, float b, float k) {
    float safeK = max(k, 0.001);
    float h = clamp(0.5 + 0.5 * (b - a) / safeK, 0.0, 1.0);
    return mix(b, a, h) - safeK * h * (1.0 - h);
}

void main() {
    vec2 p = vec2(gl_FragCoord.x / uDpr,
                  (uPointer.w - gl_FragCoord.y) / uDpr) + uViewportOrigin;

    vec2 rectCenter = uRect.xy + uRect.zw * 0.5;
    float d = sdRoundedBox(p, rectCenter, uRect.zw * 0.5, uCornerRadius);

    float liquidEnabled = uPointer.z;
    if (liquidEnabled > 0.5) {
        vec2 direction = uPointer.xy - uAnchorBulge.xy;
        float directionLength = length(direction);
        direction = directionLength > 0.001 ? direction / directionLength : vec2(1.0, 0.0);

        if (uAnchorBulge.z > 0.01) {
            vec2 bulgeCenter = uAnchorBulge.xy + direction * uAnchorBulge.z * 0.45;
            float bulgeD = length(p - bulgeCenter) - (uAnchorBulge.w + uAnchorBulge.z * 0.32);
            d = smoothUnion(d, bulgeD, max(2.0, uAnchorBulge.w * 0.65));
        }
        if (uNeck.z > 0.01) {
            float neckD = sdTaperedCapsule(p, uAnchorBulge.xy, uNeck.xy,
                max(1.0, uNeck.z * 0.72), uNeck.z);
            d = smoothUnion(d, neckD, max(1.25, uNeck.z * 0.75));
        }
        if (uDroplet.z > 0.01 && uDroplet.w > 0.001) {
            vec2 axes = vec2(uDroplet.z * (1.0 + 0.18 * uNeck.w),
                             uDroplet.z * (1.0 - 0.10 * uNeck.w));
            float dropD = sdEllipseApprox(p, uDroplet.xy, axes, direction);
            d = smoothUnion(d, dropD, max(1.5, uDroplet.z * 0.22));
        }
    }

    float aa = max(fwidth(d), 0.75 / uDpr);
    float inside = 1.0 - smoothstep(-aa, aa, d);
    float outline = 1.0 - smoothstep(0.0, aa * 1.6, abs(d));
    float glow = exp(-max(d, 0.0) * 0.105) * (1.0 - inside);
    float carryD = length(p - uCarry.xy) - uCarry.z;
    float carryInside = (1.0 - smoothstep(-aa, aa, carryD)) * uCarry.w;
    float carryOutline = (1.0 - smoothstep(0.0, aa * 1.6, abs(carryD))) * uCarry.w;
    float carryGlow = exp(-max(carryD, 0.0) * 0.105) * (1.0 - carryInside) * uCarry.w;
    inside = max(inside, carryInside);
    outline = max(outline, carryOutline);
    glow = max(glow, carryGlow);

    vec2 highlightCenter = rectCenter + vec2(-uRect.z, -uRect.w) * 0.12;
    float highlight = exp(-length(p - highlightCenter) / max(18.0, min(uRect.z, uRect.w) * 0.42));
    highlight *= inside * 0.22;

    float opacity = clamp(uOpacityFade.x * uOpacityFade.y, 0.0, 1.0);
    float fillAlpha = inside * uSurfaceColor.a * 0.12 * opacity;
    float edgeAlpha = outline * 0.70 * opacity;
    float glowAlpha = glow * uGlowColor.a * 0.34 * opacity;
    float specAlpha = highlight * opacity;
    float alpha = clamp(fillAlpha + edgeAlpha + glowAlpha + specAlpha, 0.0, 1.0);
    vec3 premultiplied = uSurfaceColor.rgb * fillAlpha
        + mix(uSurfaceColor.rgb, vec3(1.0), 0.35) * edgeAlpha
        + uGlowColor.rgb * glowAlpha
        + vec3(1.0) * specAlpha;
    outColor = vec4(min(premultiplied, vec3(alpha)), alpha);
}`;
