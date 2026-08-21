#!/usr/bin/env node
import {createHash} from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputBase = resolve(repo, '.output');
const outputRoot = resolve(outputBase, 'installables');
const appleSource = resolve(repo, 'apple/Generated/LiberNote');
const projectName = 'LiberNote.xcodeproj';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const iosBundleIds = [
  'com.chim0.LiberNote',
  'com.chim0.LiberNote.Extension',
];

function fail(message) {
  throw new Error(`Installable build failed: ${message}`);
}

function run(label, command, args, options = {}) {
  console.log(`\n→ ${label}`);
  const result = spawnSync(command, args, {
    cwd: repo,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) fail(`${label}: ${result.error.message}`);
  if (result.status !== 0) fail(`${label} exited with status ${result.status ?? 'unknown'}`);
}

function assertSafeOutput(path) {
  if (path === outputBase || !path.startsWith(`${outputBase}${sep}`)) {
    fail(`refusing to clean unsafe output path ${path}`);
  }
}

function zipDirectory(source, destination, {sequesterResources = true} = {}) {
  mkdirSync(dirname(destination), {recursive: true});
  const args = ['-c', '-k'];
  if (sequesterResources) args.push('--sequesterRsrc');
  args.push('--keepParent', source, destination);
  run(`Package ${relative(repo, destination)}`, '/usr/bin/ditto', args);
}

function copyBundle(source, destination) {
  rmSync(destination, {recursive: true, force: true});
  mkdirSync(dirname(destination), {recursive: true});
  run(`Copy ${relative(repo, destination)}`, '/usr/bin/ditto', [source, destination]);
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function parseOptions(argv) {
  const known = new Set(['--help']);
  const unknown = argv.filter((value) => !known.has(value));
  if (unknown.length) fail(`unknown option(s): ${unknown.join(', ')}`);
  return {
    help: argv.includes('--help'),
  };
}

function decodeProvisioningProfile(path) {
  const decoded = spawnSync('/usr/bin/security', ['cms', '-D', '-i', path], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (decoded.status !== 0) return null;
  const field = (keyPath) => {
    const result = spawnSync('/usr/bin/plutil', ['-extract', keyPath, 'raw', '-'], {
      encoding: 'utf8',
      input: decoded.stdout,
      maxBuffer: 8 * 1024 * 1024,
    });
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const applicationId = field('Entitlements.application-identifier');
  const teamId = field('TeamIdentifier.0');
  const expirationDate = field('ExpirationDate');
  if (!applicationId || !teamId || !expirationDate) return null;
  return {
    applicationId,
    teamId,
    expirationDate,
  };
}

function detectDevelopmentTeam() {
  const profileDirectories = [
    join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles'),
    join(homedir(), 'Library/MobileDevice/Provisioning Profiles'),
  ];
  const profiles = profileDirectories.flatMap((directory) => {
    if (!existsSync(directory)) return [];
    return readdirSync(directory)
      .filter((entry) => entry.endsWith('.mobileprovision'))
      .map((entry) => decodeProvisioningProfile(join(directory, entry)))
      .filter(Boolean);
  });
  const now = Date.now();
  const matches = new Map();
  for (const bundleId of iosBundleIds) {
    const candidates = profiles.filter((profile) => {
      return profile.applicationId.endsWith(`.${bundleId}`)
        && new Date(profile.expirationDate).getTime() > now;
    });
    candidates.sort((left, right) => (
      new Date(right.expirationDate).getTime() - new Date(left.expirationDate).getTime()
    ));
    if (candidates[0]) matches.set(bundleId, candidates[0]);
  }
  const missing = iosBundleIds.filter((bundleId) => !matches.has(bundleId));
  if (missing.length) {
    fail(`no current iOS development provisioning profile for ${missing.join(', ')}; open the iOS target in Xcode once with Automatically manage signing enabled.`);
  }
  const teamIds = [...new Set([...matches.values()].map((profile) => (
    profile.teamId
  )))].filter(Boolean);
  if (teamIds.length !== 1) {
    fail('the iOS app and extension provisioning profiles do not use the same Apple Development Team.');
  }
  return teamIds[0];
}

function printHelp() {
  console.log(`Usage:
  npm run build:installables

Artifacts:
  Chrome unpacked extension and ZIP
  Unsigned macOS Debug app and ZIP
  iOS Simulator Debug app and ZIP
  Personal Team development-signed iOS device IPA

The command derives the Apple Development Team from the existing app and
extension provisioning profiles. The device IPA requires Developer Mode and
normally expires after 7 days.`);
}

function removeCopiedUserState(projectRoot) {
  rmSync(join(projectRoot, projectName, 'project.xcworkspace', 'xcuserdata'), {recursive: true, force: true});
  rmSync(join(projectRoot, projectName, 'xcuserdata'), {recursive: true, force: true});
}

function walkForResourceMarkers(root, found = []) {
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) walkForResourceMarkers(path, found);
    else if (entry === '.libernote-resource-root') found.push(path);
  }
  return found;
}

function syncCopiedAppleResources(projectRoot) {
  const markers = walkForResourceMarkers(projectRoot);
  for (const platform of ['macos', 'ios']) {
    const matching = markers.filter((path) => readFileSync(path, 'utf8').trim() === platform);
    if (matching.length !== 1) {
      fail(`expected one ${platform} resource marker in the isolated Apple project, found ${matching.length}.`);
    }
    const source = resolve(repo, `.output/safari/${platform}`);
    const destination = dirname(matching[0]);
    if (!existsSync(join(source, 'manifest.json'))) {
      fail(`missing ${relative(repo, source)}/manifest.json.`);
    }
    for (const entry of readdirSync(destination)) {
      if (!['.gitignore', '.libernote-resource-root'].includes(entry)) {
        rmSync(join(destination, entry), {recursive: true, force: true});
      }
    }
    for (const entry of readdirSync(source)) {
      cpSync(join(source, entry), join(destination, entry), {recursive: true});
    }
  }
}

function buildXcodeApp({projectPath, scheme, destination, derivedDataPath, signingArgs = []}) {
  run(`Build ${scheme}`, 'xcodebuild', [
    '-quiet',
    '-project', projectPath,
    '-scheme', scheme,
    '-configuration', 'Debug',
    '-destination', destination,
    '-derivedDataPath', derivedDataPath,
    ...signingArgs,
    'ONLY_ACTIVE_ARCH=NO',
    'build',
  ]);
}

function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (process.platform !== 'darwin') fail('Apple installables require macOS and full Xcode.');

  const teamId = detectDevelopmentTeam();
  console.log(`Using Apple Development Team ${teamId}.`);

  assertSafeOutput(outputRoot);
  rmSync(outputRoot, {recursive: true, force: true});
  mkdirSync(outputRoot, {recursive: true});

  run('Apple toolchain preflight', npmCommand, ['run', 'apple:preflight']);
  run('Build Chrome extension', npmCommand, ['run', 'build:chrome']);
  run('Build Safari resources', npmCommand, ['run', 'build:safari']);
  run('Validate Apple scaffold', process.execPath, ['apple/tests/scaffold.mjs']);

  const chromeDirectory = join(outputRoot, 'chrome', 'LiberNote-Chrome');
  cpSync(resolve(repo, 'build'), chromeDirectory, {recursive: true});

  const workRoot = join(outputRoot, '.work', 'LiberNote');
  cpSync(appleSource, workRoot, {recursive: true});
  removeCopiedUserState(workRoot);
  syncCopiedAppleResources(workRoot);
  const projectPath = join(workRoot, projectName);

  const derivedRoot = join(outputRoot, '.derived');
  const macDerived = join(derivedRoot, 'macos');
  buildXcodeApp({
    projectPath,
    scheme: 'LiberNote (macOS)',
    destination: 'generic/platform=macOS',
    derivedDataPath: macDerived,
    signingArgs: ['CODE_SIGNING_ALLOWED=NO', 'ARCHS=arm64 x86_64'],
  });

  const iosSimulatorDerived = join(derivedRoot, 'ios-simulator');
  buildXcodeApp({
    projectPath,
    scheme: 'LiberNote (iOS)',
    destination: 'generic/platform=iOS Simulator',
    derivedDataPath: iosSimulatorDerived,
    signingArgs: ['CODE_SIGNING_ALLOWED=NO'],
  });

  const macApp = join(outputRoot, 'macos', 'LiberNote.app');
  copyBundle(join(macDerived, 'Build/Products/Debug/LiberNote.app'), macApp);
  const iosSimulatorApp = join(outputRoot, 'ios-simulator', 'LiberNote.app');
  copyBundle(
    join(iosSimulatorDerived, 'Build/Products/Debug-iphonesimulator/LiberNote.app'),
    iosSimulatorApp,
  );

  const packages = join(outputRoot, 'packages');
  const chromeZip = join(packages, 'LiberNote-Chrome.zip');
  const macZip = join(packages, 'LiberNote-macOS-unsigned-debug.zip');
  const iosSimulatorZip = join(packages, 'LiberNote-iOS-simulator-debug.zip');
  zipDirectory(chromeDirectory, chromeZip);
  zipDirectory(macApp, macZip);
  zipDirectory(iosSimulatorApp, iosSimulatorZip);

  const artifacts = [
    {
      target: 'chrome',
      installTarget: 'Chrome developer mode',
      directory: relative(outputRoot, chromeDirectory),
      package: relative(outputRoot, chromeZip),
      sha256: sha256(chromeZip),
    },
    {
      target: 'macos',
      installTarget: 'macOS Safari with Allow Unsigned Extensions enabled',
      directory: relative(outputRoot, macApp),
      package: relative(outputRoot, macZip),
      sha256: sha256(macZip),
      signed: false,
    },
    {
      target: 'ios-simulator',
      installTarget: 'iOS Simulator only',
      directory: relative(outputRoot, iosSimulatorApp),
      package: relative(outputRoot, iosSimulatorZip),
      sha256: sha256(iosSimulatorZip),
      signed: false,
    },
  ];

  const iosDeviceDerived = join(derivedRoot, 'ios-device');
  buildXcodeApp({
    projectPath,
    scheme: 'LiberNote (iOS)',
    destination: 'generic/platform=iOS',
    derivedDataPath: iosDeviceDerived,
    signingArgs: [
      `DEVELOPMENT_TEAM=${teamId}`,
      'CODE_SIGN_STYLE=Automatic',
    ],
  });
  const deviceApp = join(
    iosDeviceDerived,
    'Build/Products/Debug-iphoneos/LiberNote.app',
  );
  run('Verify iOS device signature', '/usr/bin/codesign', [
    '--verify', '--deep', '--strict', deviceApp,
  ]);
  const payloadRoot = join(outputRoot, '.ipa', 'Payload');
  copyBundle(deviceApp, join(payloadRoot, 'LiberNote.app'));
  const ipa = join(packages, 'LiberNote-iOS-personal-team-debug.ipa');
  zipDirectory(payloadRoot, ipa, {sequesterResources: false});
  artifacts.push({
    target: 'ios-device',
    installTarget: 'Personal Team registered iPhone/iPad with Developer Mode enabled',
    package: relative(outputRoot, ipa),
    sha256: sha256(ipa),
    signed: true,
    provisioning: 'Personal Team development profile; typically expires after 7 days',
  });

  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    command: 'npm run build:installables',
    artifacts,
  };
  writeFileSync(join(outputRoot, 'artifacts.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  rmSync(join(outputRoot, '.work'), {recursive: true, force: true});
  rmSync(join(outputRoot, '.derived'), {recursive: true, force: true});
  rmSync(join(outputRoot, '.ipa'), {recursive: true, force: true});

  console.log('\n✓ Installable artifacts built successfully:');
  for (const artifact of artifacts) {
    console.log(`  ${artifact.target}: ${artifact.package}`);
  }
  console.log('  manifest: artifacts.json');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

export {parseOptions};
