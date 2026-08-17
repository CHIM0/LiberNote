#!/usr/bin/env node
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(repo, 'apple/project.json'), 'utf8'));
const platform = process.argv[2];
if (!config.platforms[platform]) { console.error('Usage: node scripts/sync-apple-resources.mjs <macos|ios> [--dry-run]'); process.exit(2); }
const source = resolve(repo, config.platforms[platform].source);
const projectRoot = resolve(repo, config.projectRoot);
const dryRun = process.argv.includes('--dry-run');

function walk(root, found = []) {
  if (!existsSync(root)) return found;
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      if (!['build', 'DerivedData', '.git'].includes(entry)) walk(path, found);
    } else if (entry === '.libernote-resource-root') found.push(path);
  }
  return found;
}
if (!existsSync(join(source, 'manifest.json'))) throw new Error(`Missing ${relative(repo, source)}/manifest.json; build ${platform} first.`);
const markers = walk(projectRoot);
const matchingMarkers = markers.filter((path) => readFileSync(path, 'utf8').trim() === platform);
if (matchingMarkers.length !== 1) throw new Error(`Expected one ${platform} extension resource marker under ${relative(repo, projectRoot)}, found ${matchingMarkers.length}. Bootstrap the combined project first.`);
const destination = dirname(matchingMarkers[0]);
const rel = relative(projectRoot, destination);
if (rel === '..' || rel.startsWith(`..${sep}`)) throw new Error(`Unsafe destination outside ${relative(repo, projectRoot)}.`);
console.log(`${dryRun ? 'Would synchronize' : 'Synchronizing'} ${relative(repo, source)} -> ${relative(repo, destination)}`);
if (!dryRun) {
  for (const entry of readdirSync(destination)) {
    if (!['.gitignore', '.libernote-resource-root'].includes(entry)) rmSync(join(destination, entry), { recursive: true, force: true });
  }
  for (const entry of readdirSync(source)) cpSync(join(source, entry), join(destination, entry), { recursive: true });
}
