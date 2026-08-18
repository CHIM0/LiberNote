#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER_BEGIN = '/* LiberNote platform resources begin */';
const MARKER_END = '/* LiberNote platform resources end */';
const platforms = ['macos', 'ios'];
const display = { macos: 'macOS', ios: 'iOS' };

function fail(message) { throw new Error(`Apple project customization failed: ${message}`); }
function objectBlocks(pbx) {
  const blocks = new Map();
  const lines = pbx.split(/(?<=\n)/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^\t\t([A-F0-9]{24}) (?:\/\*.*?\*\/ )?= \{/);
    if (!match) continue;
    let depth = 0;
    let text = '';
    for (let j = i; j < lines.length; j++) {
      text += lines[j];
      depth += (lines[j].match(/\{/g) ?? []).length - (lines[j].match(/\}/g) ?? []).length;
      if (depth === 0) { blocks.set(match[1], { text, start: i, end: j }); break; }
    }
  }
  return blocks;
}
function deterministicId(label, occupied) {
  let attempt = 0;
  while (true) {
    const id = createHash('sha256').update(`LiberNote Apple resources v1:${label}:${attempt}`).digest('hex').slice(0, 24).toUpperCase();
    if (!occupied.has(id)) { occupied.add(id); return id; }
    attempt++;
  }
}
function fileType(name) {
  if (name.endsWith('.js')) return 'sourcecode.javascript';
  if (name.endsWith('.json')) return 'text.json';
  if (name.endsWith('.html')) return 'text.html';
  if (name.endsWith('.css')) return 'text.css';
  if (name.endsWith('.png')) return 'image.png';
  return 'text';
}
function insertBeforeSectionEnd(pbx, section, text) {
  const end = `/* End ${section} section */`;
  if (!pbx.includes(end)) fail(`missing ${section} section.`);
  return pbx.replace(end, `${MARKER_BEGIN}\n${text}${MARKER_END}\n${end}`);
}
function removeGeneratedSections(pbx) {
  const escaped = MARKER_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedEnd = MARKER_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return pbx
    .replace(new RegExp(`${escaped}\\n[\\s\\S]*?${escapedEnd}\\n`, 'g'), '')
    .replace(/^\s*[A-F0-9]{24} \/\* Resources-(?:macOS|iOS) \*\/,$/gm, '')
    .replace(/^\s*[A-F0-9]{24} \/\* .* in Resources \((?:macOS|iOS)\) \*\/,$/gm, '');
}
function replaceObject(pbx, oldText, newText) {
  if (!pbx.includes(oldText)) fail('project object changed during customization.');
  return pbx.replace(oldText, newText);
}
function copyResourceTree(source, destination, platform) {
  const manifest = join(source, 'manifest.json');
  if (!existsSync(manifest)) fail(`missing ${relative(process.cwd(), manifest)}.`);
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(destination)) {
    if (!['.gitignore', '.libernote-resource-root'].includes(entry)) rmSync(join(destination, entry), { recursive: true, force: true });
  }
  for (const entry of readdirSync(source)) cpSync(join(source, entry), join(destination, entry), { recursive: true });
  writeFileSync(join(destination, '.libernote-resource-root'), `${platform}\n`);
  writeFileSync(join(destination, '.gitignore'), '*\n!.gitignore\n!.libernote-resource-root\n');
}

export function customizeAppleProject({ repo, projectPath, config }) {
  const pbxPath = join(projectPath, 'project.pbxproj');
  if (!existsSync(pbxPath)) fail(`missing ${pbxPath}.`);
  let pbx = removeGeneratedSections(readFileSync(pbxPath, 'utf8'));
  let blocks = objectBlocks(pbx);
  const targets = {};
  for (const [id, block] of blocks) {
    if (!block.text.includes('isa = PBXNativeTarget;') || !block.text.includes('productType = "com.apple.product-type.app-extension";')) continue;
    const name = block.text.match(/\n\t\t\tname = "([^"]+)";/)?.[1] ?? '';
    const platform = /\(macOS\)/i.test(name) ? 'macos' : (/\(iOS\)/i.test(name) ? 'ios' : null);
    if (!platform || targets[platform]) fail(`extension target names are ambiguous (${name || id}).`);
    const phaseIds = [...block.text.matchAll(/^\t\t\t\t([A-F0-9]{24}) \/\* Resources \*\/,$/gm)].map((match) => match[1]);
    if (phaseIds.length !== 1) fail(`${name} must reference exactly one Resources phase.`);
    targets[platform] = { id, name, phaseId: phaseIds[0] };
  }
  for (const platform of platforms) if (!targets[platform]) fail(`missing ${display[platform]} extension target.`);

  const occupied = new Set([...pbx.matchAll(/\b[A-F0-9]{24}\b/g)].map((match) => match[0]));
  const generated = {};
  const extensionRoot = resolve(dirname(projectPath), 'Shared (Extension)');
  for (const platform of platforms) {
    const resourceName = `Resources-${display[platform]}`;
    const source = resolve(repo, config.platforms[platform].source);
    const destination = join(extensionRoot, resourceName);
    copyResourceTree(source, destination, platform);
    const entries = readdirSync(destination).filter((entry) => !entry.startsWith('.')).sort();
    if (!entries.includes('manifest.json') || !entries.includes('background.js')) fail(`${resourceName} is incomplete.`);
    const groupId = deterministicId(`${platform}:group`, occupied);
    const refs = entries.map((name) => ({
      name,
      refId: deterministicId(`${platform}:ref:${name}`, occupied),
      buildId: deterministicId(`${platform}:build:${name}`, occupied),
      folder: statSync(join(destination, name)).isDirectory()
    }));
    generated[platform] = { resourceName, groupId, refs };
  }

  const buildLines = [];
  const refLines = [];
  const groupLines = [];
  for (const platform of platforms) {
    const item = generated[platform];
    for (const ref of item.refs) {
      buildLines.push(`\t\t${ref.buildId} /* ${ref.name} in Resources (${display[platform]}) */ = {isa = PBXBuildFile; fileRef = ${ref.refId} /* ${ref.name} (${display[platform]}) */; };\n`);
      refLines.push(ref.folder
        ? `\t\t${ref.refId} /* ${ref.name} (${display[platform]}) */ = {isa = PBXFileReference; lastKnownFileType = folder; path = ${ref.name}; sourceTree = "<group>"; };\n`
        : `\t\t${ref.refId} /* ${ref.name} (${display[platform]}) */ = {isa = PBXFileReference; lastKnownFileType = ${fileType(ref.name)}; path = ${ref.name}; sourceTree = "<group>"; };\n`);
    }
    groupLines.push(`\t\t${item.groupId} /* ${item.resourceName} */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n${item.refs.map((ref) => `\t\t\t\t${ref.refId} /* ${ref.name} (${display[platform]}) */,\n`).join('')}\t\t\t);\n\t\t\tpath = "${item.resourceName}";\n\t\t\tsourceTree = "<group>";\n\t\t};\n`);
  }
  pbx = insertBeforeSectionEnd(pbx, 'PBXBuildFile', buildLines.join(''));
  pbx = insertBeforeSectionEnd(pbx, 'PBXFileReference', refLines.join(''));
  pbx = insertBeforeSectionEnd(pbx, 'PBXGroup', groupLines.join(''));
  blocks = objectBlocks(pbx);

  const sharedGroups = [...blocks.entries()].filter(([, block]) => block.text.includes('isa = PBXGroup;') && /path = "Shared \(Extension\)";/.test(block.text) && block.text.includes('SafariWebExtensionHandler.swift'));
  if (sharedGroups.length !== 1) fail(`expected one Shared (Extension) PBXGroup, found ${sharedGroups.length}.`);
  const [sharedId, sharedBlock] = sharedGroups[0];
  let sharedText = sharedBlock.text;
  for (const item of Object.values(generated)) sharedText = sharedText.replace(new RegExp(`^\\s*[A-F0-9]{24} \/\\* ${item.resourceName.replace('-', '\\-')} \\*\/,$`, 'gm'), '');
  const children = sharedText.match(/children = \(\n([\s\S]*?)\n\t\t\t\);/);
  if (!children) fail(`cannot read children of Shared (Extension) group ${sharedId}.`);
  const oldResourceIds = [...children[1].matchAll(/^\s*([A-F0-9]{24}) \/\* Resources \*\/,$/gm)].map((match) => match[1]);
  let newChildren = children[1].replace(/^\s*[A-F0-9]{24} \/\* Resources(?:-macOS|-iOS)? \*\/,$/gm, '').replace(/^\s*\n/gm, '');
  newChildren = `${Object.values(generated).map((item) => `\t\t\t\t${item.groupId} /* ${item.resourceName} */,`).join('\n')}\n${newChildren}`;
  sharedText = sharedText.replace(children[1], newChildren);
  pbx = replaceObject(pbx, sharedBlock.text, sharedText);

  blocks = objectBlocks(pbx);
  for (const platform of platforms) {
    const phase = blocks.get(targets[platform].phaseId);
    if (!phase || !phase.text.includes('isa = PBXResourcesBuildPhase;')) fail(`cannot resolve Resources phase for ${targets[platform].name}.`);
    const files = generated[platform].refs.map((ref) => `\t\t\t\t${ref.buildId} /* ${ref.name} in Resources (${display[platform]}) */,`).join('\n');
    const phaseText = phase.text.replace(/files = \(\n[\s\S]*?\n\t\t\t\);/, `files = (\n${files}\n\t\t\t);`);
    if (phaseText === phase.text) fail(`cannot replace Resources phase for ${targets[platform].name}.`);
    pbx = replaceObject(pbx, phase.text, phaseText);
  }

  for (const [setting, version] of [['IPHONEOS_DEPLOYMENT_TARGET', config.minimumVersions.ios], ['MACOSX_DEPLOYMENT_TARGET', config.minimumVersions.macos]]) {
    if (!pbx.includes(`${setting} =`)) fail(`missing ${setting}.`);
    pbx = pbx.replace(new RegExp(`${setting} = [^;]+;`, 'g'), `${setting} = ${version};`);
  }
  pbx = pbx.replace(/^\s*DEVELOPMENT_TEAM = [^;]*;\s*$/gm, '');
  writeFileSync(pbxPath, pbx);

  for (const oldId of oldResourceIds) {
    const oldGroup = objectBlocks(pbx).get(oldId);
    const oldPath = oldGroup?.text.match(/\n\t\t\tpath = (?:"([^"]+)"|([^;]+));/)?.slice(1).find(Boolean);
    if (oldPath === 'Shared (Extension)' || oldPath === 'Resources') {
      const oldRoot = oldPath === 'Shared (Extension)' ? join(dirname(projectPath), oldPath, 'Resources') : join(extensionRoot, oldPath);
      if (resolve(oldRoot).startsWith(`${extensionRoot}${sep}`) && existsSync(oldRoot)) rmSync(oldRoot, { recursive: true, force: true });
    }
  }
  return { pbxPath, resources: Object.fromEntries(platforms.map((platform) => [platform, join(extensionRoot, generated[platform].resourceName)])) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(readFileSync(join(repo, 'apple/project.json'), 'utf8'));
  const projects = [];
  function findProjects(root) {
    if (!existsSync(root)) return;
    for (const entry of readdirSync(root)) {
      const path = join(root, entry);
      if (!statSync(path).isDirectory()) continue;
      if (entry.endsWith('.xcodeproj')) projects.push(path); else findProjects(path);
    }
  }
  findProjects(resolve(repo, config.projectRoot));
  if (projects.length !== 1) fail(`expected one .xcodeproj, found ${projects.length}.`);
  const result = customizeAppleProject({ repo, projectPath: projects[0], config });
  console.log(`Customized ${relative(repo, result.pbxPath)}.`);
}
