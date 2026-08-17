#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(repo, 'apple/project.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const platforms = Object.keys(config.platforms);

function fail(message) { console.error(`Apple project preflight failed: ${message}`); process.exit(1); }
function inside(child, parent) { const rel = relative(parent, child); return rel !== '..' && !rel.startsWith(`..${sep}`) && !resolve(child).startsWith(`${resolve(parent)}${sep}..${sep}`); }
function walk(root, predicate, found = []) {
  if (!existsSync(root)) return found;
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) walk(path, predicate, found);
    else if (predicate(path)) found.push(path);
  }
  return found;
}
function commandAvailable(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : '';
}

for (const platform of platforms) {
  const source = resolve(repo, config.platforms[platform].source);
  if (!existsSync(join(source, 'manifest.json'))) fail(`${relative(repo, source)}/manifest.json is missing; run the ${platform} Safari web build first.`);
}

const developerDir = commandAvailable('xcode-select', ['-p']);
const packager = commandAvailable('xcrun', ['--find', 'safari-web-extension-packager']);
const fullXcode = developerDir.includes('.app/Contents/Developer');
if ((!fullXcode || !packager) && !args.has('--dry-run')) {
  fail(`full Xcode is required (selected developer directory: ${developerDir || 'none'}; safari-web-extension-packager: ${packager || 'not found'}). Install Xcode, run sudo xcode-select -s /Applications/Xcode.app/Contents/Developer, then rerun this command.`);
}

if (!args.has('--dry-run')) {
  const help = spawnSync('xcrun', ['safari-web-extension-packager', '--help'], { encoding: 'utf8' });
  const helpText = `${help.stdout ?? ''}\n${help.stderr ?? ''}`;
  for (const option of ['--project-location', '--rebuild-project', '--app-name', '--bundle-identifier', '--swift', '--macos-only', '--copy-resources', '--no-open', '--no-prompt']) {
    if (!helpText.includes(option)) fail(`installed packager does not advertise required option ${option}; inspect its --help before changing the bootstrap contract.`);
  }
}

if (args.has('--check')) {
  console.log(`Apple project preflight passed: ${packager}`);
  process.exit(0);
}

const projectRoot = resolve(repo, config.projectRoot);
const generatedBase = resolve(repo, 'apple/Generated');
if (projectRoot !== generatedBase || !inside(join(projectRoot, 'sentinel'), generatedBase)) fail(`refusing unsafe generated project path: ${projectRoot}`);
const macSource = resolve(repo, config.platforms.macos.source);
const createArgs = ['safari-web-extension-packager', macSource, '--project-location', projectRoot,
  '--app-name', config.appName, '--bundle-identifier', config.bundleIdentifier, '--swift', '--macos-only', '--copy-resources', '--no-open', '--no-prompt'];

if (args.has('--dry-run')) {
  console.log(['xcrun', ...createArgs].map((part) => JSON.stringify(part)).join(' '));
  console.log(['xcrun', 'safari-web-extension-packager', '--rebuild-project', '<discovered-single-xcodeproj>',
    '--no-open', '--no-prompt'].map((part) => JSON.stringify(part)).join(' '));
  process.exit(0);
}

rmSync(projectRoot, { recursive: true, force: true });
mkdirSync(projectRoot, { recursive: true });
let result = spawnSync('xcrun', createArgs, { cwd: repo, encoding: 'utf8', stdio: 'inherit' });
if (result.status !== 0) fail(`official packager failed to create the macOS project with exit ${result.status}.`);
let xcodeprojects = [];
function collectXcodeProjects(root) {
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (!statSync(path).isDirectory()) continue;
    if (entry.endsWith('.xcodeproj')) xcodeprojects.push(path);
    else collectXcodeProjects(path);
  }
}
collectXcodeProjects(projectRoot);
if (xcodeprojects.length !== 1) fail(`expected exactly one official .xcodeproj after macOS generation, found ${xcodeprojects.length}; output remains at ${relative(repo, projectRoot)} for inspection.`);
const xcodeproject = xcodeprojects[0];
const rebuildArgs = ['safari-web-extension-packager', '--rebuild-project', xcodeproject, '--no-open', '--no-prompt'];
result = spawnSync('xcrun', rebuildArgs, { cwd: repo, encoding: 'utf8', stdio: 'inherit' });
if (result.status !== 0) fail(`official packager failed to add iOS to the combined project with exit ${result.status}.`);
xcodeprojects = [];
collectXcodeProjects(projectRoot);
if (xcodeprojects.length !== 1) fail(`expected exactly one official .xcodeproj after rebuild, found ${xcodeprojects.length}; output remains for inspection.`);
const combinedProject = xcodeprojects[0];
const pbxproject = join(combinedProject, 'project.pbxproj');
if (!existsSync(pbxproject)) fail(`combined project has no project.pbxproj.`);
let pbx = readFileSync(pbxproject, 'utf8');
const appTargets = (pbx.match(/com\.apple\.product-type\.application/g) ?? []).length;
const extensionTargets = (pbx.match(/com\.apple\.product-type\.app-extension/g) ?? []).length;
if (appTargets < 2 || extensionTargets < 2) fail(`combined project must contain macOS+iOS app and extension targets before customization; found ${appTargets} app and ${extensionTargets} extension targets.`);
if ((pbx.match(new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${config.bundleIdentifier};`, 'g')) ?? []).length < 2) fail(`combined project does not contain both app bundle identifiers.`);
if ((pbx.match(new RegExp(`${config.bundleIdentifier.replaceAll('.', '\\.') }\\.Extension`, 'g')) ?? []).length < 2) fail(`combined project does not contain both extension bundle identifiers.`);
if (!pbx.includes('PBXCopyFilesBuildPhase') || (pbx.match(/\.appex/g) ?? []).length < 2) fail(`combined project does not expose both embedded app-extension products.`);

function classify(path) {
  const parts = relative(projectRoot, path).toLowerCase().split(sep);
  const mac = parts.some((part) => part === 'macos' || part.includes('macos'));
  const ios = parts.some((part) => part === 'ios' || part.includes('ios'));
  return mac === ios ? null : (mac ? 'macos' : 'ios');
}
function onePerPlatform(paths, description) {
  const mapped = { macos: [], ios: [] };
  for (const path of paths) {
    const platform = classify(path);
    if (!platform) fail(`cannot truthfully classify generated ${description} path ${relative(repo, path)} as macOS or iOS.`);
    mapped[platform].push(path);
  }
  for (const platform of platforms) if (mapped[platform].length !== 1) fail(`expected one ${platform} ${description}, found ${mapped[platform].length}; official output remains for inspection.`);
  return mapped;
}

const controllers = onePerPlatform(walk(projectRoot, (path) => path.endsWith(`${sep}ViewController.swift`)), 'ViewController.swift');
const resources = onePerPlatform(walk(projectRoot, (path) => path.endsWith(`${sep}manifest.json`)), 'extension resource directory');
for (const platform of platforms) {
  cpSync(resolve(repo, config.platforms[platform].viewControllerTemplate), controllers[platform][0]);
  const extensionResources = dirname(resources[platform][0]);
  writeFileSync(join(extensionResources, '.libernote-resource-root'), `${platform}\n`);
  writeFileSync(join(extensionResources, '.gitignore'), '*\n!.gitignore\n!.libernote-resource-root\n');
}

const iconSets = onePerPlatform(walk(projectRoot, (path) => path.endsWith(`${sep}Contents.json`) && dirname(path).endsWith('AppIcon.appiconset')), 'AppIcon.appiconset');
const iconSource = resolve(repo, config.appIconSource);
for (const platform of platforms) for (const iconContents of iconSets[platform]) {
  const iconSet = dirname(iconContents);
  const specs = platform === 'ios'
    ? [{ idiom: 'universal', size: '1024x1024', scale: '1x', pixels: 1024 }]
    : [16, 32, 128, 256, 512].flatMap((size) => [1, 2].map((scale) => ({ idiom: 'mac', size: `${size}x${size}`, scale: `${scale}x`, pixels: size * scale })));
  const images = [];
  for (const spec of specs) {
    const filename = `LiberNote-${spec.pixels}.png`;
    const resize = spawnSync('sips', ['-z', String(spec.pixels), String(spec.pixels), iconSource, '--out', join(iconSet, filename)], { encoding: 'utf8' });
    if (resize.status !== 0) fail(`could not create ${filename}: ${resize.stderr.trim()}`);
    images.push({ idiom: spec.idiom, size: spec.size, scale: spec.scale, filename });
  }
  writeFileSync(iconContents, `${JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2)}\n`);
}

for (const [setting, version] of [['IPHONEOS_DEPLOYMENT_TARGET', config.minimumVersions.ios], ['MACOSX_DEPLOYMENT_TARGET', config.minimumVersions.macos]]) {
  const matches = pbx.match(new RegExp(`${setting} = [^;]+;`, 'g')) ?? [];
  if (!matches.length) fail(`official combined project has no ${setting}; refusing to fabricate a build setting.`);
  pbx = pbx.replace(new RegExp(`${setting} = [^;]+;`, 'g'), `${setting} = ${version};`);
}
pbx = pbx.replace(/^\s*DEVELOPMENT_TEAM = [^;]*;\s*$/gm, '');
writeFileSync(pbxproject, pbx);
const list = spawnSync('xcodebuild', ['-list', '-project', combinedProject], { cwd: repo, encoding: 'utf8' });
if (list.status !== 0) fail(`xcodebuild could not load the combined project: ${list.stderr.trim()}`);
console.log(`Generated combined project ${relative(repo, combinedProject)} from both Safari resource trees.`);
