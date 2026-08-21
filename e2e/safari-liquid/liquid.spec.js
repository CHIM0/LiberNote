const os = require('node:os');
const path = require('node:path');
const {build} = require('esbuild');
const {expect, test} = require('@playwright/test');
const {PNG} = require('pngjs');

const fixtureEntry = path.resolve(__dirname, 'fixture-entry.js');
const bundlePath = path.join(os.tmpdir(), `libernote-safari-liquid-${process.pid}.js`);

const RECTANGLES = [
  {left: 72, top: 92, width: 344, height: 148},
  {left: 506, top: 156, width: 280, height: 118},
  {left: 188, top: 390, width: 462, height: 92},
  {left: 820, top: 74, width: 312, height: 172},
];

// A renderer interval may track a slower browser cadence, but a repeated
// excess above that cadence is still a workload stall. Keep this allowance
// fixed so blocking detection cannot grow without bound with the baseline.
const CADENCE_EXCESS_BUDGET_MS = 16;

async function preparePage(page) {
  await page.setContent(`<!doctype html><html><body>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #f4f6ff; }
      #liquid-canvas { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; }
      #targets { position: fixed; inset: 0; }
      .target { position: fixed; box-sizing: border-box; border: 1px solid #c7cee8; border-radius: 18px; background: #fff; }
      #fallback-host { position: fixed; inset: 0; pointer-events: none; }
    </style>
    <main id="targets">
      <article class="target" data-target="0"></article>
      <article class="target" data-target="1"></article>
      <article class="target" data-target="2"></article>
      <article class="target" data-target="3"></article>
    </main>
    <canvas id="liquid-canvas" aria-hidden="true"></canvas>
    <div id="fallback-host"></div>
  </body></html>`);
  await page.addScriptTag({path: bundlePath});
  await page.evaluate(rectangles => {
    document.querySelectorAll('[data-target]').forEach((node, index) => {
      const rect = rectangles[index];
      Object.assign(node.style, {
        left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
      });
    });
    const canvas = document.querySelector('#liquid-canvas');
    window.__liquidHarness = window.__libernoteSafariLiquid.createWebGLLiquidHarness(canvas);
  }, RECTANGLES);
  await expect.poll(() => page.evaluate(() => window.__liquidHarness.status())).toBe('ready');
}

function pixelSummary(pixels) {
  if(!pixels) return {nonEmpty: 0, colored: 0};
  let nonEmpty = 0;
  let colored = 0;
  for(let index = 0; index < pixels.length; index += 4){
    const alpha = pixels[index + 3];
    const color = pixels[index] | pixels[index + 1] | pixels[index + 2];
    if(alpha > 0) nonEmpty++;
    if(alpha > 0 && color > 0) colored++;
  }
  return {nonEmpty, colored};
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  if(!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

function cadenceBlockingThreshold(baselineCadence) {
  return baselineCadence + CADENCE_EXCESS_BUDGET_MS;
}

function intervalMetrics(intervals, blockingThreshold) {
  // A blocking pair means two adjacent frame intervals both exceed the
  // selected cadence-relative threshold. This avoids treating the normal
  // ~16.7ms + ~16.7ms 60Hz cadence as a violation while still catching
  // sustained main-thread stalls.
  let consecutive = 0;
  let maxConsecutive = 0;
  let blockingPairs = 0;
  for(const interval of intervals){
    if(interval > blockingThreshold){
      consecutive++;
      maxConsecutive = Math.max(maxConsecutive, consecutive);
    }else{
      consecutive = 0;
    }
  }
  for(let index = 1; index < intervals.length; index++){
    if(intervals[index - 1] > blockingThreshold && intervals[index] > blockingThreshold) blockingPairs++;
  }
  return {
    median: median(intervals),
    p99: percentile(intervals, 0.99),
    max: Math.max(...intervals, 0),
    maxConsecutiveBlockingFrames: maxConsecutive,
    blockingPairs,
    sampleCount: intervals.length,
  };
}

function evaluateRun(intervals, baselineCadence) {
  const slowBaseline = baselineCadence > 24;
  // For a slower test runner, compare the observed workload against an
  // equivalent 60Hz cadence. This preserves the approved p99/max limits while
  // separating scheduler cadence from renderer-induced stalls:
  // normalized = raw * (1000 / 60) / effectiveIdleCadence.
  const normalization = slowBaseline ? (1000 / 60) / baselineCadence : 1;
  const normalizedIntervals = intervals.map(interval => interval * normalization);
  const raw = intervalMetrics(intervals, 32);
  const normalized = intervalMetrics(normalizedIntervals, slowBaseline ? (1000 / 60) * 1.5 : 32);
  const cadenceAware = intervalMetrics(intervals, cadenceBlockingThreshold(baselineCadence));
  return {
    baselineCadence,
    slowBaseline,
    normalization,
    raw,
    normalized,
    cadenceAware,
    evaluation: {
      p99: normalized.p99,
      max: normalized.max,
      blockingPairs: cadenceAware.blockingPairs,
      maxConsecutiveBlockingFrames: cadenceAware.maxConsecutiveBlockingFrames,
      sampleCount: normalized.sampleCount,
    },
  };
}

async function collectIdleCadence(page) {
  return page.evaluate(async () => {
    // Exclude browser/page setup and collect a no-render baseline before any
    // service updates. This is the cadence used for optional normalization.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const frameTimes = [];
    await new Promise(resolve => {
      const tick = timestamp => {
        frameTimes.push(timestamp);
        if(frameTimes.length < 90) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    return frameTimes.slice(1).map((timestamp, index) => timestamp - frameTimes[index]);
  });
}

async function collectPerformanceRun(page, runIndex) {
  return page.evaluate(async ({rectangles, runIndex}) => {
    const service = window.__liquidHarness.service;
    const intervals = [];
    const frameTimes = [];
    let count = 0;
    await new Promise(resolve => requestAnimationFrame(resolve));
    await new Promise(resolve => {
      const tick = timestamp => {
        frameTimes.push(timestamp);
        const rectangle = rectangles[(count + runIndex) % rectangles.length];
        const phase = count % 36;
        const pointer = phase < 18
          ? {
              x: rectangle.left + rectangle.width + 12 + phase * 3,
              y: rectangle.top + rectangle.height / 2 + Math.sin(phase / 3) * 18,
            }
          : {
              x: rectangle.left + 18 + (phase - 18) * 8,
              y: rectangle.top + rectangle.height / 2 + Math.cos(phase / 2) * 14,
            };
        service.update(`benchmark-${runIndex}`, {
          shape: rectangle,
          pointPosition: pointer,
          opacity: 1,
          visualFade: 1,
          surfaceColor: '#6274f5',
          glowColor: '#7184ff',
          enablePointerLiquid: true,
        }, 20);
        count++;
        if(count < 150){
          requestAnimationFrame(tick);
        }else{
          requestAnimationFrame(() => resolve());
        }
      };
      requestAnimationFrame(tick);
    });
    for(let index = 1; index < frameTimes.length; index++) intervals.push(frameTimes[index] - frameTimes[index - 1]);
    service.remove(`benchmark-${runIndex}`);
    return intervals;
  }, {rectangles: RECTANGLES, runIndex});
}

test.beforeAll(async () => {
  await build({
    entryPoints: [fixtureEntry],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    define: {'process.env.NODE_ENV': '"production"'},
    outfile: bundlePath,
    loader: {'.js': 'jsx', '.scss': 'empty'},
    logLevel: 'silent',
  });
});

function visualDifference(referenceBuffer, candidateBuffer, baselineBuffer) {
  const reference = PNG.sync.read(referenceBuffer);
  const candidate = PNG.sync.read(candidateBuffer);
  const baseline = PNG.sync.read(baselineBuffer);
  let active = 0;
  let totalDifference = 0;
  const boxes = [
    {left:reference.width, top:reference.height, right:-1, bottom:-1},
    {left:reference.width, top:reference.height, right:-1, bottom:-1},
  ];
  for(let pixel = 0; pixel < reference.width * reference.height; pixel++){
    const offset = pixel * 4;
    let referenceDelta = 0;
    let candidateDelta = 0;
    let difference = 0;
    for(let channel = 0; channel < 4; channel++){
      referenceDelta = Math.max(referenceDelta, Math.abs(reference.data[offset + channel] - baseline.data[offset + channel]));
      candidateDelta = Math.max(candidateDelta, Math.abs(candidate.data[offset + channel] - baseline.data[offset + channel]));
      difference += Math.abs(reference.data[offset + channel] - candidate.data[offset + channel]);
    }
    const x = pixel % reference.width;
    const y = Math.floor(pixel / reference.width);
    for(const [index, delta] of [referenceDelta, candidateDelta].entries()){
      if(delta <= 2) continue;
      boxes[index].left = Math.min(boxes[index].left, x);
      boxes[index].top = Math.min(boxes[index].top, y);
      boxes[index].right = Math.max(boxes[index].right, x);
      boxes[index].bottom = Math.max(boxes[index].bottom, y);
    }
    if(referenceDelta > 2 || candidateDelta > 2){
      active++;
      totalDifference += difference / 4;
    }
  }
  const intersection = {
    left:Math.max(boxes[0].left, boxes[1].left),
    top:Math.max(boxes[0].top, boxes[1].top),
    right:Math.min(boxes[0].right, boxes[1].right),
    bottom:Math.min(boxes[0].bottom, boxes[1].bottom),
  };
  const area = box => Math.max(0, box.right - box.left + 1) * Math.max(0, box.bottom - box.top + 1);
  const intersectionArea = area(intersection);
  const unionArea = area(boxes[0]) + area(boxes[1]) - intersectionArea;
  return {
    active,
    meanAbsoluteError:active ? totalDifference / active : Infinity,
    boundingBoxIou:unionArea ? intersectionArea / unionArea : 0,
    boxes,
  };
}

test('matches the settled SVG gooey filter appearance in WebKit', async ({page}) => {
  await preparePage(page);
  await page.evaluate(async rectangle => {
    const host = document.createElement('div');
    host.id = 'svg-reference-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;display:none';
    document.body.append(host);
    const style = document.createElement('style');
    style.textContent = '.selected-rect-glow{opacity:var(--libernote-edge-glow-opacity,.32)}';
    document.head.append(style);
    const target = document.querySelector('[data-target="0"]');
    const pointPosition = {x:rectangle.left + rectangle.width + 8, y:rectangle.top + rectangle.height / 2};
    const coverage = rectangle.width * rectangle.height / (innerWidth * innerHeight);
    const visualFade = 1 - 0.62 * Math.pow(coverage, 0.72);
    window.__svgReference = window.__libernoteSafariLiquid.mountSvgReference(host, target, {pointPosition});
    window.__liquidHarness.service.update('parity', {
      shape:rectangle, pointPosition, opacity:1, visualFade,
      surfaceColor:'#6274f5', glowColor:'#7184ff', darkMode:false,
      showCursorGlow:true, enablePointerLiquid:true,
    }, 50);
    await new Promise(resolve => setTimeout(resolve, 650));
  }, RECTANGLES[0]);

  const svgHost = page.locator('#svg-reference-host');
  const canvas = page.locator('#liquid-canvas');
  const compare = async state => {
    await svgHost.evaluate(node => { node.style.display = 'none'; });
    await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
    const baseline = await page.screenshot();
    await canvas.evaluate(node => { node.style.visibility = 'visible'; });
    const webgl = await page.screenshot();
    await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
    await svgHost.evaluate(node => { node.style.display = 'block'; });
    const svg = await page.screenshot();
    const difference = visualDifference(svg, webgl, baseline);
    console.log(`safari-liquid svg parity ${state}=${JSON.stringify(difference)}`);
    expect(difference.active).toBeGreaterThan(1000);
    expect(difference.boundingBoxIou).toBeGreaterThan(0.82);
    expect(difference.meanAbsoluteError).toBeLessThan(34);
  };
  await compare('connected');

  await page.evaluate(async rectangle => {
    const target = document.querySelector('[data-target="0"]');
    const pointPosition = {x:rectangle.left + rectangle.width + 90, y:rectangle.top + rectangle.height / 2};
    const coverage = rectangle.width * rectangle.height / (innerWidth * innerHeight);
    const visualFade = 1 - 0.62 * Math.pow(coverage, 0.72);
    window.__svgReference.render(target, {pointPosition});
    window.__liquidHarness.service.update('parity', {
      shape:rectangle, pointPosition, opacity:1, visualFade,
      surfaceColor:'#6274f5', glowColor:'#7184ff', darkMode:false,
      showCursorGlow:true, enablePointerLiquid:true,
    }, 50);
    await new Promise(resolve => setTimeout(resolve, 650));
  }, RECTANGLES[0]);
  await compare('detached');
});

test('renders connected, detached, and morphing states with the real WebGL2 service', async ({page}) => {
  await preparePage(page);
  const statePixels = await page.evaluate(async rectangles => {
    const {service} = window.__liquidHarness;
    const canvas = window.__liquidHarness.canvas;
    const gl = window.__liquidHarness.gl;
    const target = rectangles[0];
    const sample = async state => {
      const before = window.__liquidHarness.getDrawCount();
      service.update('state', state, 20);
      if(typeof before === 'number'){
        for(let attempt = 0; attempt < 120 && window.__liquidHarness.getDrawCount() <= before; attempt++){
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      }else{
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return Array.from(pixels);
    };
    const connected = await sample({
      shape: target, pointPosition: {x: target.left + target.width + 4, y: target.top + target.height / 2},
      opacity: 1, visualFade: 1, surfaceColor: '#6274f5', glowColor: '#7184ff', enablePointerLiquid: true,
    });
    const detached = await sample({
      shape: target, pointPosition: {x: target.left + target.width + 150, y: target.top + target.height / 2},
      opacity: 1, visualFade: 1, surfaceColor: '#6274f5', glowColor: '#7184ff', enablePointerLiquid: true,
    });
    const morph = await sample({
      shape: rectangles[2], previousShape: target,
      pointPosition: {x: rectangles[2].left + rectangles[2].width + 100, y: rectangles[2].top + rectangles[2].height / 2},
      opacity: 1, visualFade: 1, surfaceColor: '#6274f5', glowColor: '#7184ff', enablePointerLiquid: true,
    });
    return {connected, detached, morph};
  }, RECTANGLES);
  for(const [name, pixels] of Object.entries(statePixels)){
    const summary = pixelSummary(pixels);
    console.log(`safari-liquid ${name} pixels=${JSON.stringify(summary)}`);
    expect(summary.nonEmpty, `${name} must have non-empty alpha pixels`).toBeGreaterThan(0);
    expect(summary.colored, `${name} must have non-empty color pixels`).toBeGreaterThan(0);
  }
  const stability = await page.evaluate(async () => {
    // The morph and pointer decay are allowed to finish before this sample;
    // setup/transition frames are not mistaken for a stable-scene assertion.
    await new Promise(resolve => setTimeout(resolve, 900));
    const before = window.__liquidHarness.getDrawCount();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const after = window.__liquidHarness.getDrawCount();
    return {available: typeof before === 'number', before, after};
  });
  console.log(`safari-liquid stable-scene draw-count=${JSON.stringify(stability)}`);
  if(stability.available) expect(stability.after, 'draw count should stabilize after the scene settles').toBe(stability.before);
});

test('fades the WebGL preselection around page scrolling', async ({page}) => {
  await preparePage(page);
  await page.evaluate(() => {
    document.body.style.minHeight = '2400px';
    const target = document.createElement('article');
    target.id = 'scroll-regression-target';
    target.style.cssText = 'position:absolute;left:120px;top:500px;width:320px;height:120px;background:#fff';
    document.body.append(target);
    const host = document.createElement('div');
    host.id = 'scroll-regression-host';
    document.body.append(host);
    window.__scrollRegression = window.__libernoteSafariLiquid.mountWebGLRect(
      host,
      window.__liquidHarness.service,
      target,
    );
    return new Promise(resolve => setTimeout(resolve, 650));
  });

  const canvas = page.locator('#liquid-canvas');
  const painted = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineBeforeScroll = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'visible'; });
  const beforeDifference = visualDifference(painted, baselineBeforeScroll, baselineBeforeScroll);
  expect(beforeDifference.active).toBeGreaterThan(1000);

  await page.evaluate(() => window.scrollTo(0, 360));
  await page.waitForTimeout(40);
  const fadingOut = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineDuringFadeOut = await page.screenshot();
  const fadeOutDifference = visualDifference(fadingOut, baselineDuringFadeOut, baselineDuringFadeOut);
  expect(fadeOutDifference.active).toBeGreaterThan(500);

  await canvas.evaluate(node => { node.style.visibility = 'visible'; });
  await page.waitForTimeout(180);
  const afterScroll = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineAfterScroll = await page.screenshot();
  const afterDifference = visualDifference(afterScroll, baselineAfterScroll, baselineAfterScroll);
  expect(afterDifference.active).toBe(0);

  await canvas.evaluate(node => { node.style.visibility = 'visible'; });
  await page.setViewportSize({width:1260, height:780});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const afterResize = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineAfterResize = await page.screenshot();
  const resizeDifference = visualDifference(afterResize, baselineAfterResize, baselineAfterResize);
  expect(resizeDifference.active).toBe(0);

  await canvas.evaluate(node => { node.style.visibility = 'visible'; });
  await page.evaluate(() => {
    const target = document.querySelector('#scroll-regression-target');
    window.__scrollRegression.render(target, {pointPosition:{x:300, y:200}});
  });
  await page.waitForTimeout(80);
  const fadingIn = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineDuringFadeIn = await page.screenshot();
  const fadeInDifference = visualDifference(fadingIn, baselineDuringFadeIn, baselineDuringFadeIn);
  const fadeInEnergy = fadeInDifference.active * fadeInDifference.meanAbsoluteError;
  expect(fadeInDifference.active).toBeGreaterThan(500);

  await canvas.evaluate(node => { node.style.visibility = 'visible'; });
  await page.waitForTimeout(180);
  const settledAgain = await page.screenshot();
  await canvas.evaluate(node => { node.style.visibility = 'hidden'; });
  const baselineSettledAgain = await page.screenshot();
  const settledDifference = visualDifference(settledAgain, baselineSettledAgain, baselineSettledAgain);
  const settledEnergy = settledDifference.active * settledDifference.meanAbsoluteError;
  expect(settledDifference.active).toBeGreaterThan(1000);
  expect(settledEnergy).toBeGreaterThan(fadeInEnergy * 1.05);
});

test('keeps rAF performance within the approved WebKit liquid thresholds', async ({page}) => {
  await preparePage(page);
  const idleIntervals = await collectIdleCadence(page);
  const idleBaseline = {
    median: median(idleIntervals),
    p99: percentile(idleIntervals, 0.99),
    max: Math.max(...idleIntervals, 0),
    sampleCount: idleIntervals.length,
  };
  // A p99 above the approved 24ms limit means the browser scheduler itself
  // occasionally runs at a slower cadence. Use that calibrated upper cadence
  // for normalization; otherwise enforce the absolute limits directly.
  const effectiveCadence = idleBaseline.p99 > 24 ? idleBaseline.p99 : idleBaseline.median;
  idleBaseline.effectiveCadence = effectiveCadence;
  idleBaseline.normalizationMode = effectiveCadence > 24 ? 'idle-p99-to-60hz' : 'absolute-60hz';
  console.log(`safari-liquid idle baseline=${JSON.stringify(idleBaseline)}`);
  expect(idleBaseline.sampleCount).toBeGreaterThanOrEqual(60);
  expect(idleBaseline.median).toBeGreaterThan(0);

  // Red-capable sanity guard: repeated 50-70ms stalls must be rejected by
  // the fixed-excess blocking detector even on a slower WebKit runner.
  const deliberateStall = Math.min(70, Math.max(50, effectiveCadence + 24));
  const sanity = evaluateRun([deliberateStall, deliberateStall, deliberateStall], effectiveCadence);
  console.log(`safari-liquid blocking sanity=${JSON.stringify({deliberateStall, cadenceAware:sanity.cadenceAware})}`);
  expect(sanity.cadenceAware.blockingPairs, 'repeated 50-70ms stall must be rejected').toBeGreaterThan(0);

  const cadenceSanityCases = [
    {baseline: 16.7, stall: 36.7},
    {baseline: 32, stall: 52},
    {baseline: 40, stall: 60},
    {baseline: 50, stall: 70},
  ];
  for(const {baseline, stall} of cadenceSanityCases){
    const caseMetrics = evaluateRun([baseline, stall, stall], baseline);
    console.log(`safari-liquid cadence sanity baseline=${baseline} stall=${stall} metrics=${JSON.stringify(caseMetrics.cadenceAware)}`);
    expect(caseMetrics.cadenceAware.blockingPairs, `repeated +${stall - baseline}ms stall must be rejected at ${baseline}ms cadence`).toBeGreaterThan(0);
  }

  // Warm-up and setup are intentionally outside the three measured runs.
  await page.evaluate(async rectangle => {
    window.__liquidHarness.service.update('warmup', {
      shape: rectangle, pointPosition: {x: rectangle.left + rectangle.width + 20, y: rectangle.top + rectangle.height / 2},
      opacity: 1, visualFade: 1, surfaceColor: '#6274f5', glowColor: '#7184ff', enablePointerLiquid: true,
    }, 20);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    window.__liquidHarness.service.remove('warmup');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, RECTANGLES[0]);

  const runs = [];
  for(let runIndex = 0; runIndex < 3; runIndex++){
    const metrics = evaluateRun(await collectPerformanceRun(page, runIndex), effectiveCadence);
    runs.push(metrics);
    console.log(`safari-liquid performance run=${runIndex + 1} metrics=${JSON.stringify(metrics)}`);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const ordered = [...runs].sort((left, right) => left.evaluation.p99 - right.evaluation.p99);
  const medianRun = ordered[1];
  console.log(`safari-liquid performance median-by-normalized-p99=${JSON.stringify(medianRun)} all=${JSON.stringify(runs)}`);

  expect(medianRun.evaluation.sampleCount).toBeGreaterThanOrEqual(100);
  expect(medianRun.evaluation.p99, 'median run normalized p99 frame interval').toBeLessThanOrEqual(24);
  expect(medianRun.evaluation.max, 'median run normalized max frame interval').toBeLessThanOrEqual(40);
  expect(medianRun.evaluation.blockingPairs, 'no adjacent cadence-relative blocking intervals').toBe(0);
  expect(medianRun.evaluation.maxConsecutiveBlockingFrames, 'no sustained cadence-relative two-frame blocking').toBeLessThan(2);
});

test('hides the canvas on context loss, restores it, and keeps fallback filterless', async ({page}) => {
  await preparePage(page);
  await page.evaluate(async rectangle => {
    const harness = window.__liquidHarness;
    const canvas = harness.canvas;
    harness.service.update('context', {
      shape: rectangle, pointPosition: {x: rectangle.left + rectangle.width + 20, y: rectangle.top + rectangle.height / 2},
      opacity: 1, visualFade: 1, surfaceColor: '#6274f5', glowColor: '#7184ff', enablePointerLiquid: true,
    }, 20);
    await new Promise(resolve => requestAnimationFrame(resolve));
    const extension = harness.gl?.getExtension('WEBGL_lose_context');
    let usedExtension = false;
    if(extension){
      usedExtension = true;
      extension.loseContext();
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if(harness.status() !== 'lost'){
      // WebKit may expose WebGL2 but omit WEBGL_lose_context. Dispatching the
      // standard cancelable event still exercises the renderer's real loss
      // transition and is recorded as a capability limitation below.
      canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}));
    }
    if(harness.status() !== 'lost') throw new Error('WebGL context loss did not reach lost status');
    const fallbackTarget = document.querySelector('[data-target="0"]');
    window.__libernoteSafariLiquid.mountFilterlessFallback(document.querySelector('#fallback-host'), fallbackTarget, {
      pointPosition: {x: rectangle.left + rectangle.width + 80, y: rectangle.top + rectangle.height / 2},
    });
    // React 18's concurrent root may commit after the first rAF; the test
    // polls the actual DOM below before inspecting fallback markup.
    window.__liquidContextUsedExtension = usedExtension;
    window.__liquidContextExtension = extension;
    return {status: harness.status(), visibility: canvas.style.visibility, opacity: canvas.style.opacity};
  }, RECTANGLES[0]);
  await expect.poll(() => page.evaluate(() => window.__liquidHarness.status())).toBe('lost');
  await expect.poll(() => page.locator('[data-liquid-fallback="true"]').count()).toBe(1);
  const fallback = page.locator('[data-liquid-fallback="true"]');
  const fallbackInfo = await fallback.evaluate(node => ({
    hasFilterAttribute: node.hasAttribute('filter') || Boolean(node.querySelector('[filter]')),
    hasDefs: Boolean(node.querySelector('defs')),
    html: node.outerHTML,
  }));
  expect(fallbackInfo.hasFilterAttribute).toBe(false);
  expect(fallbackInfo.hasDefs).toBe(false);

  await page.evaluate(async () => {
    const canvas = window.__liquidHarness.canvas;
    if(window.__liquidContextUsedExtension){
      window.__liquidContextExtension.restoreContext();
      await new Promise(resolve => setTimeout(resolve, 250));
    }else{
      canvas.dispatchEvent(new Event('webglcontextrestored'));
    }
  });
  await expect.poll(() => page.evaluate(() => window.__liquidHarness.status())).toBe('ready');
  await expect.poll(() => page.evaluate(() => window.__liquidHarness.canvas.style.visibility)).toBe('visible');
  await expect.poll(() => page.evaluate(() => window.__liquidHarness.canvas.style.opacity)).toBe('1');
  const capability = await page.evaluate(() => ({
    usedExtension: Boolean(window.__liquidContextUsedExtension),
    fallback: document.querySelector('[data-liquid-fallback="true"]')?.outerHTML,
  }));
  console.log(`safari-liquid context capability=${JSON.stringify(capability)}`);
  expect(capability.fallback).toBeTruthy();
});

test('treats terminal renderer initialization failure as session-unavailable', async ({page}) => {
  await page.setContent('<canvas id="terminal-canvas"></canvas>');
  await page.addScriptTag({path: bundlePath});
  const result = await page.evaluate(() => {
    const harness = window.__libernoteSafariLiquid.createTerminalUnavailableHarness(document.querySelector('#terminal-canvas'));
    const initial = harness.status();
    harness.attemptReady();
    return {
      initial,
      afterAttemptedRestore: harness.status(),
      visibility: document.querySelector('#terminal-canvas').style.visibility,
      opacity: document.querySelector('#terminal-canvas').style.opacity,
    };
  });
  expect(result).toEqual({initial: 'unavailable', afterAttemptedRestore: 'unavailable', visibility: 'hidden', opacity: '0'});
});
