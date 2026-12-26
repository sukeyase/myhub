'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const [, , mode, installed, application] = process.argv;
const bindingPath = 'node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node';
const ordinaryBinding = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(CSC_|WIN_CSC_|ELECTRON_RUN_AS_NODE$|NODE_PATH$|NODE_OPTIONS$)/i.test(key)) delete env[key];
}
env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
env.npm_config_offline = 'true';
env.ELECTRON_SKIP_BINARY_DOWNLOAD = '1';

function createFixture(scratch) {
  const fixture = path.join(scratch, 'fixture');
  fs.mkdirSync(fixture);
  fs.mkdirSync(path.join(fixture, 'node_modules'));
  fs.copyFileSync(path.join(__dirname, 'probe.cjs'), path.join(fixture, 'probe.cjs'));
  const template = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.template.json')));
  for (const [source, name] of [
    [installed, 'better-sqlite3-multiple-ciphers'],
    [installed, 'node-addon-api'],
    [application, 'better-sqlite3']
  ]) {
    fs.cpSync(path.join(source, 'node_modules', name), path.join(fixture, 'node_modules', name),
      { recursive: true, errorOnExist: true, force: false });
  }
  for (const relative of [bindingPath, ordinaryBinding]) {
    assert(fs.statSync(path.join(fixture, relative)).size > 0);
  }
  if (mode === '--package') {
    const modules = path.join(application, 'node_modules');
    const version = (name) =>
      JSON.parse(fs.readFileSync(path.join(modules, name, 'package.json'))).version;
    assert.equal(version('electron'), '45.3.3');
    assert.equal(version('electron-builder'), '24.13.3');
    template.build.electronDist = path.join(modules, 'electron', 'dist');
    assert(fs.statSync(path.join(template.build.electronDist, 'electron.exe')).isFile());
  }
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify(template, null, 2));
  return fixture;
}

function packageFixture(scratch, fixture) {
  const cli = path.join(application, 'node_modules', 'electron-builder', 'cli.js');
  const log = fs.openSync(path.join(scratch, 'build.log'), 'wx');
  try {
    const build = spawnSync(process.execPath, [cli, '--win', '--x64', '--dir', '--publish', 'never'],
      { cwd: fixture, env, windowsHide: true, stdio: ['ignore', log, log], timeout: 300_000 });
    assert.equal(build.status, 0);
  } finally {
    fs.closeSync(log);
  }
  const packed = path.join(fixture, 'dist', 'win-unpacked');
  const resources = path.join(packed, 'resources');
  assert(fs.statSync(path.join(resources, 'app.asar')).size > 0);
  const unpacked = path.join(resources, 'app.asar.unpacked');
  assert(fs.statSync(path.join(unpacked, ordinaryBinding)).size > 0);
  return {
    executable: path.join(packed, 'MyHubDriverProbe.exe'),
    args: [],
    binding: path.join(unpacked, bindingPath)
  };
}

async function runPhase(target, root, phase, key) {
  const chromium = mode === '--package' ? [
    '--user-data-dir=' + path.join(root, 'profile'),
    '--disable-breakpad',
    '--disable-background-networking'
  ] : [];
  const child = spawn(target.executable, [...target.args, ...chromium, phase, root], {
    cwd: root,
    env: { ...env, TEMP: path.join(root, 'temp'), TMP: path.join(root, 'temp') },
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true
  });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill(), 60_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
    child.stdin.on('error', () => child.kill());
    child.stdin.end(key);
  });
  const report = JSON.parse(fs.readFileSync(path.join(root, phase + '.json')));
  process.stdout.write(JSON.stringify(report) + '\n');
  assert.equal(report.phase, phase);
  assert.equal(report.runtime, mode === '--package' ? '45.3.3' : 'node');
  assert.equal(report.pass, 1);
  assert.equal(code, 0);
}

function scan(directory) {
  let count = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      count += scan(filename);
      continue;
    }
    assert(entry.isFile());
    const data = fs.readFileSync(filename);
    assert(!data.includes(Buffer.from('PRIVATE_CANARY_7429')));
    assert(!data.includes(Buffer.from('PRIVATE_CANARY_7429', 'utf16le')));
    count++;
  }
  return count;
}

async function main() {
  let stage = 'arguments';
  let key;
  try {
    assert(['--package', '--node'].includes(mode));
    assert(process.platform === 'win32' && process.arch === 'x64');
    assert(path.isAbsolute(installed) && path.isAbsolute(application));
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'myhub-s02-driver-'));
    // This is disclosed for first-failure preservation, separately from anonymous phase results.
    process.stderr.write('Evidence directory ' + scratch + '\n');
    stage = 'fixture';
    const fixture = createFixture(scratch);
    stage = 'build';
    const target = mode === '--package' ? packageFixture(scratch, fixture) : {
      executable: process.execPath,
      args: [path.join(fixture, 'probe.cjs')],
      binding: path.join(fixture, bindingPath)
    };
    const root = path.join(scratch, 'synthetic');
    fs.mkdirSync(root);
    for (const name of ['store', 'snapshot', 'restored', 'temp', 'profile', 'crash']) {
      fs.mkdirSync(path.join(root, name));
    }
    fs.writeFileSync(path.join(root, 'probe-owner'), '', { flag: 'wx' });
    key = randomBytes(32);
    for (const phase of ['seed', 'cold-1', 'cold-2']) {
      stage = phase;
      await runPhase(target, root, phase, key);
    }
    stage = 'missing';
    const heldBinding = target.binding + '.held';
    fs.renameSync(target.binding, heldBinding);
    try {
      await runPhase(target, root, 'missing', key);
    } finally {
      fs.renameSync(heldBinding, target.binding);
    }
    stage = 'post-exit-scan';
    const filesScanned = scan(root);
    process.stdout.write(JSON.stringify({ phase: 'complete', pass: 1, filesScanned }) + '\n');
  } catch {
    process.stdout.write(JSON.stringify({ phase: stage, pass: 0 }) + '\n');
    process.exitCode = 1;
  } finally {
    if (key) key.fill(0);
  }
}

main();
