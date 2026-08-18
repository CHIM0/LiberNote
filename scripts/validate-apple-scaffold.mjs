#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(repo, 'apple/project.json'), 'utf8'));
const errors = [];
if (config.bundleIdentifier !== 'com.chim0.LiberNote') errors.push('unexpected base bundle identifier');
if (config.minimumVersions.ios !== '16.4' || config.minimumVersions.macos !== '12.0') errors.push('unexpected deployment targets');
if (config.appIconSource !== 'src/static/images/icon-512.png' || !existsSync(join(repo, config.appIconSource))) errors.push('missing reusable app icon source');
if (config.projectRoot !== 'apple/Generated') errors.push('Apple platforms must share one generated project root');
for (const platform of ['macos', 'ios']) {
  const item = config.platforms[platform];
  if ('projectRoot' in item) errors.push(`${platform} must not declare an independent project root`);
  if ('packagerFlag' in item) errors.push(`${platform} must not model an independent packager invocation`);
  if (item.source !== `.output/safari/${platform}`) errors.push(`${platform} source is not platform-isolated`);
  for (const path of [item.viewControllerTemplate, 'scripts/apple-project.mjs', 'scripts/sync-apple-resources.mjs']) {
    if (!existsSync(join(repo, path))) errors.push(`missing ${path}`);
  }
  const swift = readFileSync(join(repo, item.viewControllerTemplate), 'utf8');
  if (!swift.includes('Enable') || !swift.includes('Settings') || !swift.includes('allow')) errors.push(`${platform} UI does not explain enablement and authorization`);
}
if (!existsSync(join(repo, 'scripts/apple-project-transform.mjs'))) errors.push('missing Apple project transformer');
const appleIgnore = readFileSync(join(repo, 'apple/.gitignore'), 'utf8');
if (appleIgnore.includes('/Generated/')) errors.push('generated native projects must remain trackable');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('Apple scaffold structure is valid.');
