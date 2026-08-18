import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(readFileSync(resolve(repo, 'apple/project.json'), 'utf8'));
assert.equal(config.minimumVersions.macos, '12.0');
assert.equal(config.minimumVersions.ios, '16.4');
const validate = spawnSync(process.execPath, ['scripts/validate-apple-scaffold.mjs'], { cwd: repo, encoding: 'utf8' });
assert.equal(validate.status, 0, validate.stderr);
const preflight = spawnSync(process.execPath, ['scripts/apple-project.mjs', '--check'], { cwd: repo, encoding: 'utf8' });
const packager = spawnSync('xcrun', ['--find', 'safari-web-extension-packager'], { cwd: repo, encoding: 'utf8' });
if (packager.status === 0) assert.equal(preflight.status, 0, preflight.stderr);
else {
  assert.notEqual(preflight.status, 0, 'Command Line Tools-only host must fail preflight');
  assert.match(preflight.stderr, /full Xcode is required/);
}
const dryRun = spawnSync(process.execPath, ['scripts/apple-project.mjs', '--dry-run'], { cwd: repo, encoding: 'utf8' });
assert.equal(dryRun.status, 0, dryRun.stderr);
const commands = dryRun.stdout.trim().split('\n');
assert.equal(commands.length, 2, 'combined bootstrap must issue create then rebuild commands');
assert.match(commands[0], /\.output\/safari\/macos/);
assert.match(commands[0], /--project-location/);
assert.match(commands[0], /--copy-resources/);
assert.doesNotMatch(commands[0], /\.output\/safari\/ios/);
assert.match(commands[1], /--rebuild-project/);
assert.doesNotMatch(commands[1], /\.output\/safari\/(macos|ios)/);
assert.doesNotMatch(commands[1], /--ios-only/);

const project = resolve(repo, 'apple/Generated/LiberNote/LiberNote.xcodeproj/project.pbxproj');
const transform = () => spawnSync(process.execPath, ['scripts/apple-project-transform.mjs'], { cwd: repo, encoding: 'utf8' });
const first = transform();
assert.equal(first.status, 0, first.stderr);
const firstHash = createHash('sha256').update(readFileSync(project)).digest('hex');
const second = transform();
assert.equal(second.status, 0, second.stderr);
const secondHash = createHash('sha256').update(readFileSync(project)).digest('hex');
assert.equal(secondHash, firstHash, 'Apple project transformation must be byte-idempotent');
const pbx = readFileSync(project, 'utf8');
assert.match(pbx, /MACOSX_DEPLOYMENT_TARGET = 12\.0;/);
assert.match(pbx, /IPHONEOS_DEPLOYMENT_TARGET = 16\.4;/);
assert.doesNotMatch(pbx, /DEVELOPMENT_TEAM =/);
assert.match(pbx, /Resources-macOS/);
assert.match(pbx, /Resources-iOS/);

const iosManifest = JSON.parse(readFileSync(resolve(repo, 'apple/Generated/LiberNote/Shared (Extension)/Resources-iOS/manifest.json'), 'utf8'));
assert.equal(iosManifest.host_permissions.some((permission) => permission.includes('127.0.0.1')), false);
const iosBackground = readFileSync(resolve(repo, 'apple/Generated/LiberNote/Shared (Extension)/Resources-iOS/background.js'), 'utf8');
assert.match(iosBackground, /a\("safari-ios"\)/);
assert.match(iosBackground, /agentBridge:c/);
assert.match(iosBackground, /c&&function\(\)/, 'agent bridge startup must remain capability-gated');
const appHtml = readFileSync(resolve(repo, 'apple/Generated/LiberNote/Shared (App)/Resources/Base.lproj/Main.html'), 'utf8');
assert.match(appHtml, /turn on LiberNote/);
assert.match(appHtml, /Safari (?:Extensions preferences|extension in Settings)/);
console.log('Apple scaffold tests passed.');
