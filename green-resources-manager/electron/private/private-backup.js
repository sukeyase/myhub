'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, createHmac, timingSafeEqual, randomUUID } = require('node:crypto');
const { fault } = require('./credentials');
const { createManagedMedia } = require('./managed-media');
const { createPrivateAttachments } = require('./private-attachments');

const backupCodes = [
  'PRIVATE_BACKUP_CANCELLED', 'PRIVATE_BACKUP_DAMAGED', 'PRIVATE_BACKUP_LOW_SPACE',
  'PRIVATE_BACKUP_UNSUPPORTED', 'PRIVATE_BACKUP_CONFLICT', 'PRIVATE_RESTORE_CONFLICT',
  'PRIVATE_RESTORE_INTERRUPTED'
];
const FORMAT = 'myhub-private-backup';
const VERSION = 1;
const MANIFEST = 'manifest.json';
const MAX_MANIFEST = 8 * 1024 * 1024;
const RESERVE = 8n * 1024n * 1024n;
const DATABASE = 'private.db';
const CREDENTIALS = 'credentials.json';
const OBJECT_NAME = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.bin$/;
const ARCHIVE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SCOPE = { index: 0, attachments: 1, 'managed-media': 2 };
const CATEGORIES = ['attachments', 'media'];
const KNOWN_SIDECARS = ['private.db-wal', 'private.db-shm', 'private.db-journal'];

function damaged() {
  return fault('PRIVATE_BACKUP_DAMAGED');
}

function stat(filename) {
  try {
    return fs.lstatSync(filename, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function stamp(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
}

function canonical(filename, info) {
  const real = fs.realpathSync.native(filename);
  const normalize = process.platform === 'win32' ? (value) => value.toLowerCase() : (value) => value;
  if (normalize(real) !== normalize(filename) || !info) throw damaged();
}

function checkDirectory(filename) {
  const info = stat(filename);
  if (!info?.isDirectory()) throw damaged();
  canonical(filename, info);
  return info;
}

function checkFile(filename) {
  const info = stat(filename);
  if (!info?.isFile() || info.nlink !== 1n || info.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw damaged();
  }
  canonical(filename, info);
  return info;
}

function inventory(directory, { archive = false, sidecars = false } = {}) {
  checkDirectory(directory);
  const files = new Map();
  for (const name of fs.readdirSync(directory).sort()) {
    const location = path.join(directory, name);
    if (name === DATABASE || name === CREDENTIALS || (archive && name === MANIFEST)) {
      files.set(name, checkFile(location));
    } else if (sidecars && KNOWN_SIDECARS.includes(name)) {
      checkFile(location);
    } else if (CATEGORIES.includes(name)) {
      checkDirectory(location);
      for (const leaf of fs.readdirSync(location).sort()) {
        if (!OBJECT_NAME.test(leaf)) throw damaged();
        files.set(name + '/' + leaf, checkFile(path.join(location, leaf)));
      }
    } else {
      throw damaged();
    }
  }
  if (!files.has(DATABASE) || !files.has(CREDENTIALS) || (archive && !files.has(MANIFEST))) {
    throw damaged();
  }
  return files;
}

function scopeIncludes(scope, filename) {
  if (filename.startsWith('attachments/')) return SCOPE[scope] >= 1;
  if (filename.startsWith('media/')) return SCOPE[scope] >= 2;
  return filename === DATABASE || filename === CREDENTIALS;
}

function inventorySizes(entries) {
  return Array.from(entries.values()).reduce((total, info) => total + info.size, 0n);
}

function space(directory, bytes) {
  const { bsize, bavail } = fs.statfsSync(directory, { bigint: true });
  const available = bsize * bavail;
  const required = bytes + RESERVE;
  return { available: String(available), required: String(required), sufficient: available >= required };
}

function requireSpace(directory, bytes) {
  if (!space(directory, bytes).sufficient) throw fault('PRIVATE_BACKUP_LOW_SPACE');
}

function checkCredentialShape(metadata) {
  if (Object.keys(metadata).sort().join(',') !== 'device,libraryId,recovery,version' ||
      Object.keys(metadata.recovery).sort().join(',') !== 'ciphertext,iv,salt,tag') throw damaged();
}

function authenticate(key, index) {
  return createHmac('sha256', key).update('myhub private backup manifest v1\0')
    .update(JSON.stringify(index)).digest();
}

async function transfer(directory, filename, expected, current, destination) {
  const source = path.join(directory, filename);
  if (stamp(checkFile(source)) !== stamp(expected)) throw damaged();
  const input = await fs.promises.open(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  let output;
  try {
    const opened = await input.stat({ bigint: true });
    if (opened.nlink !== 1n || stamp(opened) !== stamp(expected)) throw damaged();
    if (destination) {
      const target = path.join(destination, filename);
      if (filename.includes('/')) fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      checkDirectory(path.dirname(target));
      output = await fs.promises.open(target, 'wx', 0o600);
    }
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let read = 0n;
    while (read < expected.size) {
      current();
      const length = Number(expected.size - read > BigInt(buffer.length)
        ? BigInt(buffer.length) : expected.size - read);
      const { bytesRead } = await input.read(buffer, 0, length, null);
      if (!bytesRead) throw damaged();
      read += BigInt(bytesRead);
      hash.update(buffer.subarray(0, bytesRead));
      for (let offset = 0; output && offset < bytesRead;) {
        const { bytesWritten } = await output.write(buffer, offset, bytesRead - offset, null);
        if (!bytesWritten) throw fault('PRIVATE_STORAGE_ERROR');
        offset += bytesWritten;
      }
    }
    if (stamp(checkFile(source)) !== stamp(expected) ||
        stamp(await input.stat({ bigint: true })) !== stamp(expected)) throw damaged();
    await output?.sync();
    current();
    return [filename, String(expected.size), hash.digest('hex')];
  } finally {
    try {
      await output?.close();
    } finally {
      await input.close();
    }
  }
}

function manifestIndex(directory, files, key) {
  const entry = files.get(MANIFEST);
  if (entry.size < 1n || entry.size > BigInt(MAX_MANIFEST)) throw damaged();
  const filename = path.join(directory, MANIFEST);
  const fd = fs.openSync(filename, 'r');
  let manifest;
  try {
    if (stamp(fs.fstatSync(fd, { bigint: true })) !== stamp(entry)) throw damaged();
    manifest = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (stamp(checkFile(filename)) !== stamp(entry)) throw damaged();
  } catch {
    throw damaged();
  } finally {
    fs.closeSync(fd);
  }
  const { index, tag } = manifest || {};
  if (index?.format !== FORMAT) throw damaged();
  if (index.version !== VERSION) throw fault('PRIVATE_BACKUP_UNSUPPORTED');
  if (typeof tag !== 'string' || !/^[0-9a-f]{64}$/.test(tag) ||
      !timingSafeEqual(authenticate(key, index), Buffer.from(tag, 'hex'))) {
    throw damaged();
  }
  if (!Object.hasOwn(SCOPE, index.scope) || !Array.isArray(index.entries) ||
      index.entries.length !== files.size - 1 ||
      !Number.isSafeInteger(index.omitted?.attachments) || index.omitted.attachments < 0 ||
      !Number.isSafeInteger(index.omitted?.media) || index.omitted.media < 0 ||
      (SCOPE[index.scope] >= 1 && index.omitted.attachments) ||
      (SCOPE[index.scope] >= 2 && index.omitted.media)) throw damaged();
  const seen = new Set();
  for (const row of index.entries) {
    if (!Array.isArray(row) || row.length !== 3) throw damaged();
    const [name, length, hash] = row;
    if (typeof name !== 'string' || !files.has(name) || seen.has(name) ||
        !scopeIncludes(index.scope, name) || length !== String(files.get(name).size) ||
        typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw damaged();
    seen.add(name);
  }
  return { index, archiveIdentity: tag };
}

function writeManifest(directory, index, key) {
  const bytes = JSON.stringify({ index, tag: authenticate(key, index).toString('hex') }) + '\n';
  if (Buffer.byteLength(bytes) > MAX_MANIFEST) throw fault('PRIVATE_BACKUP_UNSUPPORTED');
  const fd = fs.openSync(path.join(directory, MANIFEST), 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

async function verifyPayload(directory, files, index, current, destination) {
  for (const [name, , expected] of index.entries) {
    const [, , actual] = await transfer(directory, name, files.get(name), current, destination);
    if (actual !== expected) throw damaged();
  }
  compareInventories(files, inventory(directory, { archive: true }));
}

function compareInventories(before, after) {
  if (before.size !== after.size) throw damaged();
  for (const [name, info] of before) {
    if (!after.has(name) || stamp(after.get(name)) !== stamp(info)) throw damaged();
  }
}

function flushDirectory(directory) {
  // Windows Node cannot open a directory for fsync. Every copied payload file is flushed.
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function flushTree(directory) {
  for (const category of CATEGORIES) {
    const child = path.join(directory, category);
    if (stat(child)) flushDirectory(child);
  }
  flushDirectory(directory);
}

function cleanStage(stage, owned) {
  const live = checkDirectory(stage);
  if (live.dev !== owned.dev || live.ino !== owned.ino) throw damaged();
  fs.rmSync(stage, { recursive: true, force: true });
}

// The store provides the only access to key material and serializes all private database work.
function bindPrivateBackup({ root, vault, previous, run, runMaintenance, withFreshKey, checkpoint,
  prepareRestored, rootAnchor, available }) {
  const archives = path.join(root, 'archives');

  async function action(input, operation, maintenance = true) {
    if (input?.authorized !== true) throw fault('PRIVATE_CONFIRMATION_REQUIRED');
    const request = { ...input };
    if (request.signal?.aborted) throw fault('PRIVATE_BACKUP_CANCELLED');
    const enter = maintenance ? runMaintenance : run;
    return enter(async (assertCurrent, coordinated) => {
      const current = () => {
        assertCurrent();
        if (request.signal?.aborted) throw fault('PRIVATE_BACKUP_CANCELLED');
      };
      current();
      rootAnchor(root);
      return operation(request, current, coordinated);
    });
  }

  function archivePath(name) {
    if (typeof name !== 'string' || !ARCHIVE_NAME.test(name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)) {
      throw fault('PRIVATE_INVALID_INPUT');
    }
    return path.join(archives, name);
  }

  function vaultState() {
    const live = stat(vault);
    const prior = stat(previous);
    if (live) checkDirectory(vault);
    if (prior) checkDirectory(previous);
    return { conflict: Boolean(live), rollbackAvailable: Boolean(prior), interrupted: !live && Boolean(prior) };
  }

  function describe(index, files) {
    const size = inventorySizes(files);
    const included = { attachments: 0, media: 0 };
    for (const [name] of index.entries) {
      if (name.includes('/')) included[name.split('/')[0]]++;
    }
    // The v1 archive directory itself is the restore version boundary.
    return { version: VERSION, scope: index.scope, included, omitted: index.omitted, bytes: String(size),
      ...vaultState(), space: space(root, size) };
  }

  function create(input) {
    return action(input, (request, current, coordinated) => {
      const target = archivePath(request.name);
      if (!Object.hasOwn(SCOPE, request.scope) || request.recoveryCode !== undefined) {
        throw fault('PRIVATE_INVALID_INPUT');
      }
      if (vaultState().interrupted) throw fault('PRIVATE_RESTORE_INTERRUPTED');
      if (!stat(vault)) throw fault('PRIVATE_NOT_CONFIGURED');
      if (stat(archives)) checkDirectory(archives);
      if (stat(target)) throw fault('PRIVATE_BACKUP_CONFLICT');

      return withFreshKey(vault, request, async (entry, key) => {
        checkCredentialShape(entry.metadata);
        const files = inventory(vault, { sidecars: true });
        const selected = new Map();
        const omitted = { attachments: 0, media: 0 };
        for (const [name, info] of files) {
          if (scopeIncludes(request.scope, name)) selected.set(name, info);
          else omitted[name.split('/')[0]]++;
        }
        if ((omitted.attachments || omitted.media) && request.acceptOmissions !== true) {
          throw fault('PRIVATE_CONFIRMATION_REQUIRED');
        }
        requireSpace(stat(archives) ? archives : root, inventorySizes(selected));
        await checkpoint(entry, key, (connection, libraryId) => verifyObjects({
          connection, libraryId, root, directory: vault, files, current, coordinated
        }), current);
        const stable = inventory(vault);
        if (files.size !== stable.size) throw damaged();
        for (const [name, initial] of files) {
          const latest = stable.get(name);
          if (!latest || (name !== DATABASE && stamp(latest) !== stamp(initial))) throw damaged();
          if (selected.has(name)) selected.set(name, latest);
        }
        requireSpace(stat(archives) ? archives : root, inventorySizes(selected));
        fs.mkdirSync(archives, { recursive: true, mode: 0o700 });
        checkDirectory(archives);
        const stage = fs.mkdtempSync(path.join(archives, '.incoming-'));
        const stagedDirectory = checkDirectory(stage);
        let published = false;
        try {
          const entries = [];
          for (const [name, info] of selected) entries.push(await transfer(vault, name, info, current, stage));
          compareInventories(stable, inventory(vault));
          const index = { format: FORMAT, version: VERSION, scope: request.scope, omitted, entries };
          writeManifest(stage, index, key);
          flushTree(stage);
          current();
          if (stat(target)) throw fault('PRIVATE_BACKUP_CONFLICT');
          fs.renameSync(stage, target);
          published = true;
          return { version: VERSION, scope: index.scope, omitted };
        } finally {
          if (!published) cleanStage(stage, stagedDirectory);
        }
      }, current);
    });
  }

  function openArchive(request, current, operation) {
    const directory = archivePath(request.name);
    checkDirectory(archives);
    const files = inventory(directory, { archive: true });
    return withFreshKey(directory, request, (entry, key) => {
      checkCredentialShape(entry.metadata);
      const { index, archiveIdentity } = manifestIndex(directory, files, key);
      return operation(directory, files, index, key, archiveIdentity);
    }, current);
  }

  function preview(input) {
    return action(input, (request, current) => openArchive(request, current, async (directory, files, index, _key, archiveIdentity) => {
      await verifyPayload(directory, files, index, current);
      return Object.defineProperty(describe(index, files), 'archiveIdentity', { value: archiveIdentity });
    }), false);
  }

  function authorizeReplacement(request, current, coordinated) {
    if (typeof request.currentPassword !== 'string') throw fault('PRIVATE_CONFIRMATION_REQUIRED');
    return withFreshKey(vault, { password: request.currentPassword }, (entry, key) => {
      const files = inventory(vault, { sidecars: true });
      if (!coordinated && Array.from(files.keys()).some((name) => name.includes('/'))) {
        throw fault('PRIVATE_BUSY');
      }
      return checkpoint(entry, key, undefined, current);
    }, current);
  }

  function restore(input) {
    return action(input, (request, current, coordinated) => openArchive(request, current, async (directory, files, index, key, archiveIdentity) => {
      if (request.expectedArchiveIdentity !== undefined && request.expectedArchiveIdentity !== archiveIdentity) {
        throw fault('PRIVATE_BACKUP_CONFLICT');
      }
      const state = vaultState();
      if (state.interrupted) throw fault('PRIVATE_RESTORE_INTERRUPTED');
      if (state.rollbackAvailable || (state.conflict && request.replace !== true)) {
        throw fault('PRIVATE_RESTORE_CONFLICT');
      }
      if (state.conflict && typeof request.currentPassword !== 'string') {
        throw fault('PRIVATE_CONFIRMATION_REQUIRED');
      }
      if (request.recoveryCode !== undefined && request.newPassword === undefined) {
        throw fault('PRIVATE_CONFIRMATION_REQUIRED');
      }
      if ((index.omitted.attachments || index.omitted.media) && request.acceptOmissions !== true) {
        throw fault('PRIVATE_CONFIRMATION_REQUIRED');
      }
      requireSpace(root, inventorySizes(files));
      const stage = path.join(root, '.vault-restore-' + randomUUID());
      fs.mkdirSync(stage, { mode: 0o700 });
      const stagedDirectory = checkDirectory(stage);
      let published = false;
      try {
        await verifyPayload(directory, files, index, current, stage);
        const copied = inventory(stage);
        await prepareRestored(stage, key, request.newPassword, (connection, libraryId) => verifyObjects({
          connection, libraryId, root, directory: stage, files: inventory(stage, { sidecars: true }),
          current, coordinated: true, index
        }), current);
        const verified = inventory(stage);
        compareInventories(
          new Map([...copied].filter(([name]) => name.includes('/'))),
          new Map([...verified].filter(([name]) => name.includes('/')))
        );
        flushTree(stage);
        if (state.conflict) await authorizeReplacement(request, current, coordinated);
        current();
        compareInventories(verified, inventory(stage));
        switchVault(stage, state.conflict ? previous : undefined);
        published = true;
        return { rollbackAvailable: state.conflict };
      } finally {
        if (!published) cleanStage(stage, stagedDirectory);
      }
    }));
  }

  function switchVault(incoming, retained) {
    checkDirectory(incoming);
    const live = stat(vault);
    if (Boolean(live) !== Boolean(retained) || (retained && stat(retained))) {
      throw fault('PRIVATE_RESTORE_CONFLICT');
    }
    if (retained) fs.renameSync(vault, retained);
    try {
      flushDirectory(root);
      fs.renameSync(incoming, vault);
    } catch {
      if (retained) {
        try {
          fs.renameSync(retained, vault);
        } catch {
          throw fault('PRIVATE_RESTORE_INTERRUPTED');
        }
      }
      throw fault('PRIVATE_STORAGE_ERROR');
    }
  }

  function rollback(input) {
    return action(input, async (request, current, coordinated) => {
      const state = vaultState();
      if (!state.rollbackAvailable) throw fault('PRIVATE_RESTORE_CONFLICT');
      // The old database was checkpointed before publication. Verify it before moving either vault.
      await withFreshKey(previous, request, (entry, key) => checkpoint(entry, key,
        (connection, libraryId) => verifyObjects({
          connection, libraryId, root, directory: previous, files: inventory(previous, { sidecars: true }),
          current, coordinated: true, allowMissing: true
        }), current), current);
      if (state.conflict) await authorizeReplacement(request, current, coordinated);
      current();
      switchVault(previous, state.conflict ? path.join(root, '.vault-displaced-' + randomUUID()) : undefined);
      return { rollbackAvailable: false };
    });
  }

  function status() {
    try {
      rootAnchor(root);
      return { available: available(), ...vaultState() };
    } catch {
      return { available: false, conflict: false, rollbackAvailable: false, interrupted: false };
    }
  }

  return { status, create, preview, restore, rollback };
}

async function verifyObjects({ connection, libraryId, root, directory, files, current, coordinated, index, allowMissing }) {
  const options = {
    root, store: { withDatabase: (fn) => fn(connection) },
    vaultDirectory: directory === path.join(root, 'vault') ? undefined : directory
  };
  const sources = [
    { category: 'attachments', table: 'private_attachments', createStorage: createPrivateAttachments },
    { category: 'media', table: 'private_managed_media', createStorage: createManagedMedia }
  ];
  for (const { category, table, createStorage } of sources) {
    const prefix = category + '/';
    const present = new Set([...files.keys()].filter((name) => name.startsWith(prefix)));
    const schema = connection.prepare('SELECT 1 FROM sqlite_schema WHERE type = ? AND name = ?').get('table', table);
    const rows = schema ? connection.prepare(`SELECT object_id, library_id, ready FROM ${table}`).all() : [];
    if (!coordinated && (present.size || rows.length)) throw fault('PRIVATE_BUSY');
    const storage = createStorage(options);
    let missing = 0;
    for (const row of rows) {
      current();
      const name = row.object_id + '.bin';
      if (row.ready !== 1 || row.library_id !== libraryId || !OBJECT_NAME.test(name)) throw damaged();
      const input = { objectId: row.object_id, libraryId, assertCurrent: current };
      try {
        if (present.delete(prefix + name)) {
          await storage.verifyObject(input);
        } else {
          if (category === 'attachments') storage.registeredSize(input);
          missing++;
        }
      } catch {
        current();
        throw damaged();
      }
    }
    if (present.size) {
      // Legacy callers already recognize this refusal for unregistered attachments.
      throw category === 'attachments' ? fault('PRIVATE_BACKUP_UNSUPPORTED') : damaged();
    }
    if ((index && index.omitted[category] !== missing) || (!index && !allowMissing && missing)) throw damaged();
  }
}

module.exports = { bindPrivateBackup, backupCodes };
