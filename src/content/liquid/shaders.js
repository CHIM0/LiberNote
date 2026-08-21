// Safari WebGL2 replica of SvgLiquidRect's SVG filter graph. Geometry is
// rasterized into SourceGraphic first, then the same conceptual stages are
// evaluated as texture passes: Gaussian blur -> alpha threshold (goo) ->
// morphology outline -> diffused edge glow -> premultiplied composition.

export const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const MASK_VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPosition;
layout(location = 1) in float aAlpha;
uniform vec4 uViewport;
out float vAlpha;

void main() {
    vec2 local = (aPosition - uViewport.xy) / uViewport.zw;
    gl_Position = vec4(local.x * 2.0 - 1.0, 1.0 - local.y * 2.0, 0.0, 1.0);
    vAlpha = aAlpha;
}`;

export const MASK_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in float vAlpha;
out vec4 outColor;

void main() {
    outColor = vec4(vAlpha);
}`;

export const BLUR_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D uTexture;
uniform vec2 uTexelDirection;
uniform float uSigma;
out vec4 outColor;

void main() {
    vec2 uv = gl_FragCoord.xy / vec2(textureSize(uTexture, 0));
    if(uSigma <= 0.01){
        outColor = texture(uTexture, uv);
        return;
    }
    vec4 sum = vec4(0.0);
    float weightSum = 0.0;
    // Seventeen bilinear samples span ±4 sigma. This tracks WebKit's SVG
    // Gaussian envelope closely without the cost of a 100+ tap physical kernel.
    for(int index = -8; index <= 8; index++){
        float normalized = float(index) * 0.5;
        float weight = exp(-0.5 * normalized * normalized);
        vec2 offset = uTexelDirection * (normalized * uSigma);
        sum += texture(uTexture, uv + offset) * weight;
        weightSum += weight;
    }
    outColor = sum / max(weightSum, 0.0001);
}`;

export const EDGE_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D uBlurredSource;
uniform vec3 uGoo;
uniform vec2 uTextureSize;
out vec4 outColor;

float gooAt(vec2 uv) {
    return clamp(texture(uBlurredSource, uv).a * uGoo.x + uGoo.y, 0.0, 1.0);
}

float erodedGoo(vec2 uv, float radius) {
    float value = 1.0;
    for(int y = -2; y <= 2; y++){
        for(int x = -2; x <= 2; x++){
            vec2 offset = vec2(float(x), float(y)) * (radius * 0.5) / uTextureSize;
            value = min(value, gooAt(uv + offset));
        }
    }
    return value;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uTextureSize;
    float goo = gooAt(uv);
    float edge = max(goo - erodedGoo(uv, uGoo.z), 0.0);
    outColor = vec4(edge);
}`;

export const HALO_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform vec2 uViewportOrigin;
uniform float uDpr;
uniform float uCanvasHeight;
uniform vec4 uHalo;
uniform vec3 uGlowColor;
out vec4 outColor;

void main() {
    vec2 p = vec2(gl_FragCoord.x / uDpr,
                  (uCanvasHeight - gl_FragCoord.y) / uDpr) + uViewportOrigin;
    float t = length(p - uHalo.xy) / max(uHalo.z, 0.001);
    if(t >= 1.0 || uHalo.w <= 0.0){
        outColor = vec4(0.0);
        return;
    }
    vec3 color;
    float alpha;
    if(t <= 0.34){
        float stage = t / 0.34;
        color = mix(vec3(1.0), uGlowColor, stage);
        alpha = mix(0.32, 0.17, stage);
    }else{
        color = uGlowColor;
        alpha = 0.17 * (1.0 - (t - 0.34) / 0.66);
    }
    alpha *= uHalo.w;
    outColor = vec4(color * alpha, alpha);
}`;

export const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

uniform sampler2D uBlurredSource;
uniform sampler2D uBaseMask;
uniform sampler2D uEdgeGlow;
uniform sampler2D uHaloTexture;
uniform vec2 uTextureSize;
uniform vec2 uViewportOrigin;
uniform float uDpr;
uniform float uCanvasHeight;
uniform vec3 uSurfaceColor;
uniform vec4 uStyle;
uniform vec3 uGoo;
uniform vec4 uCarry;
out vec4 outColor;

float gooAt(vec2 uv) {
    return clamp(texture(uBlurredSource, uv).a * uGoo.x + uGoo.y, 0.0, 1.0);
}

float erodedGoo(vec2 uv, float radius) {
    float value = 1.0;
    for(int y = -2; y <= 2; y++){
        for(int x = -2; x <= 2; x++){
            vec2 offset = vec2(float(x), float(y)) * (radius * 0.5) / uTextureSize;
            value = min(value, gooAt(uv + offset));
        }
    }
    return value;
}

vec4 layer(vec3 color, float alpha) {
    return vec4(color * alpha, alpha);
}

vec4 over(vec4 foreground, vec4 background) {
    return foreground + background * (1.0 - foreground.a);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uTextureSize;
    float goo = gooAt(uv);
    float outline = max(goo - erodedGoo(uv, uGoo.z), 0.0);
    float edgeGlow = texture(uEdgeGlow, uv).a;

    vec4 result = layer(uSurfaceColor, edgeGlow * uStyle.z);
    result = over(layer(uSurfaceColor, goo * uStyle.x), result);
    result = over(layer(uSurfaceColor, outline * uStyle.y), result);

    if(uCarry.z > 0.01 && uCarry.w > 0.001){
        vec2 p = vec2(gl_FragCoord.x / uDpr,
                      (uCanvasHeight - gl_FragCoord.y) / uDpr) + uViewportOrigin;
        float signedDistance = length(p - uCarry.xy) - uCarry.z;
        float aa = max(fwidth(signedDistance), 0.65 / uDpr);
        float fill = 1.0 - smoothstep(-aa, aa, signedDistance);
        float stroke = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, abs(signedDistance));
        result = over(layer(uSurfaceColor, fill * uStyle.x * uCarry.w), result);
        result = over(layer(uSurfaceColor, stroke * uStyle.y * uCarry.w), result);
    }

    vec4 halo = texture(uHaloTexture, uv);
    halo *= texture(uBaseMask, uv).a;
    result = over(halo, result);
    outColor = result;
}`;
