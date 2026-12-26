'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { types } = require('node:util');
const { fault, validatePassword, readMetadata, recoveryPhrase, recoverKey,
  createDeviceEnvelope, unlockKey, createMetadata } = require('./credentials');
const { bindPrivateBackup, backupCodes } = require('./private-backup');

const DATABASE = 'private.db';
const CREDENTIALS = 'credentials.json';
const HEADER = Buffer.from('SQLite format 3\0');
const SAFE_CODES = new Set([
  'PRIVATE_UNAVAILABLE', 'PRIVATE_NOT_CONFIGURED', 'PRIVATE_ALREADY_CONFIGURED',
  'PRIVATE_CONFIRMATION_REQUIRED', 'PRIVATE_INVALID_INPUT', 'PRIVATE_INVALID_CREDENTIALS',
  'PRIVATE_RETRY_LATER', 'PRIVATE_BUSY', 'PRIVATE_LOCKED', 'PRIVATE_STORE_DAMAGED',
  'PRIVATE_STORAGE_ERROR', ...backupCodes
]);

function defaultDriver() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw fault('PRIVATE_UNAVAILABLE');
  return require('better-sqlite3-multiple-ciphers/win32-x64');
}

function statIfPresent(filename) {
  try {
    return fs.lstatSync(filename, { bigint: true });
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function identity(info) {
  return info && [info.dev, info.ino].join(':');
}

function readExisting(vault) {
  try {
    const root = fs.lstatSync(path.dirname(vault), { bigint: true });
    const directory = fs.lstatSync(vault, { bigint: true });
    if (!root.isDirectory() || !directory.isDirectory()) throw fault('PRIVATE_STORE_DAMAGED');
    const dbPath = path.join(vault, DATABASE);
    const metadataPath = path.join(vault, CREDENTIALS);
    const data = fs.lstatSync(dbPath, { bigint: true });
    const metadata = fs.lstatSync(metadataPath, { bigint: true });
    if (!data.isFile() || data.nlink !== 1n || data.size < 4096n ||
        !metadata.isFile() || metadata.nlink !== 1n || metadata.size > 16384n) {
      throw fault('PRIVATE_STORE_DAMAGED');
    }
    const sidecars = ['-wal', '-shm', '-journal'].map((suffix) => {
      const info = statIfPresent(dbPath + suffix);
      if (info && (!info.isFile() || info.nlink !== 1n)) throw fault('PRIVATE_STORE_DAMAGED');
      return info;
    });
    const identities = [root, directory, data, metadata, ...sidecars].map(identity);
    const header = Buffer.alloc(HEADER.length);
    const fd = fs.openSync(dbPath, 'r');
    try {
      if (fs.readSync(fd, header) !== header.length || header.equals(HEADER)) {
        throw fault('PRIVATE_STORE_DAMAGED');
      }
    } finally {
      fs.closeSync(fd);
    }
    const bytes = fs.readFileSync(metadataPath);
    return { dbPath, metadataPath, bytes, metadata: readMetadata(bytes), identities };
  } catch {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
}

function recheck(vault, prior) {
  const live = readExisting(vault);
  if (live.identities.some((value, index) => value !== prior.identities[index]) ||
      !live.bytes.equals(prior.bytes)) {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
  return live;
}

function rootAnchor(root) {
  let candidate = root;
  let info = statIfPresent(candidate);
  while (!info) {
    const parent = path.dirname(candidate);
    if (parent === candidate) throw fault('PRIVATE_STORE_DAMAGED');
    candidate = parent;
    info = statIfPresent(candidate);
  }
  if (!info.isDirectory() ||
      fs.realpathSync.native(candidate).toLowerCase() !== candidate.toLowerCase()) {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
  return identity(info);
}

function writeNew(filename, metadata) {
  const fd = fs.openSync(filename, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(metadata) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function replaceCredentials(existing, device) {
  const staged = existing.metadataPath + '.' + randomUUID();
  try {
    writeNew(staged, { ...existing.metadata, device });
    // Refuse to replace credentials changed since the operation started.
    if (!fs.readFileSync(existing.metadataPath).equals(existing.bytes)) throw fault('PRIVATE_BUSY');
    fs.renameSync(staged, existing.metadataPath);
  } finally {
    if (statIfPresent(staged)) fs.unlinkSync(staged);
  }
}

function pragma(db, name) {
  return db.pragma(name, { simple: true });
}

function openEncrypted(Driver, filename, key, create, readonly = false) {
  const db = new Driver(filename, { fileMustExist: !create, readonly });
  try {
    db.pragma("cipher = 'chacha20'");
    db.key(key);
    db.pragma('temp_store = MEMORY');
    if (pragma(db, 'cipher') !== 'chacha20' || Number(pragma(db, 'hmac_check')) !== 1 ||
        db.prepare('SELECT sqlite3mc_version() AS version').get().version !== 'SQLite3 Multiple Ciphers 2.7.1' ||
        pragma(db, 'temp_store') !== 2) {
      throw fault('PRIVATE_UNAVAILABLE');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function validateDatabase(db, expectedId) {
  if (pragma(db, 'integrity_check') !== 'ok' ||
      pragma(db, 'user_version') !== 1 ||
      db.prepare('SELECT library_id FROM private_library WHERE singleton = 1').get()?.library_id !== expectedId) {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
}

function flushFile(filename) {
  const fd = fs.openSync(filename, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function seedDatabase(Driver, filename, key, libraryId) {
  const db = openEncrypted(Driver, filename, key, true);
  try {
    db.transaction(() => {
      db.exec('CREATE TABLE private_library (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), library_id TEXT NOT NULL)');
      db.prepare('INSERT INTO private_library VALUES (1, ?)').run(libraryId);
      db.pragma('user_version = 1');
    })();
    validateDatabase(db, libraryId);
  } finally {
    db.close();
  }
  flushFile(filename);
}

// This owner is instantiated once in the main process for a dedicated root.
function createPrivateStore({ root, safeStorage, loadDriver = defaultDriver, now = () => performance.now(),
  beginBackupMaintenance } = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw fault('PRIVATE_INVALID_INPUT');
  if (beginBackupMaintenance !== undefined && typeof beginBackupMaintenance !== 'function') {
    throw fault('PRIVATE_INVALID_INPUT');
  }
  root = path.resolve(root);
  const vault = path.join(root, 'vault');
  const previous = path.join(root, '.vault-previous');
  let Driver;
  let generation = 0;
  let database;
  let databaseIdentity;
  let busy = false;
  let backupAdmissionPending = false;
  let backupAdmissionFailed = false;
  let failures = 0;
  let retryUntil = 0;

  function available() {
    try {
      if (typeof safeStorage?.encryptString !== 'function' ||
          typeof safeStorage.decryptString !== 'function' ||
          !safeStorage.isEncryptionAvailable() ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) {
        return false;
      }
      if (!Driver) {
        const Selected = loadDriver();
        const probe = new Selected(':memory:');
        try {
          if (typeof probe.key !== 'function' ||
              probe.prepare('SELECT sqlite3mc_version() AS version').get().version !== 'SQLite3 Multiple Ciphers 2.7.1') {
            return false;
          }
        } finally {
          probe.close();
        }
        Driver = Selected;
      }
      return true;
    } catch {
      return false;
    }
  }

  function configured() {
    rootAnchor(root);
    const present = Boolean(statIfPresent(vault));
    if (!present && statIfPresent(previous)) throw fault('PRIVATE_RESTORE_INTERRUPTED');
    return present;
  }

  function retryAfterMs() {
    return Math.max(0, Math.ceil(retryUntil - now()));
  }

  function status() {
    try {
      const exists = configured();
      if (exists) readExisting(vault);
      return { configured: exists, available: available(), retryAfterMs: retryAfterMs() };
    } catch {
      return { configured: true, available: false, retryAfterMs: retryAfterMs() };
    }
  }

  function close() {
    generation++;
    closeConnection();
  }

  function closeConnection() {
    const connection = database;
    database = undefined;
    databaseIdentity = undefined;
    try {
      connection?.close();
    } catch {
      throw fault('PRIVATE_STORAGE_ERROR');
    }
  }

  async function run(operation, requireCurrent = false) {
    if (busy) throw fault('PRIVATE_BUSY');
    if (retryAfterMs()) throw fault('PRIVATE_RETRY_LATER');
    if (!available()) throw fault('PRIVATE_UNAVAILABLE');
    busy = true;
    const started = generation;
    const current = () => {
      if (generation !== started) throw fault('PRIVATE_LOCKED');
    };
    try {
      const result = await operation(current);
      if (requireCurrent) current();
      failures = 0;
      retryUntil = 0;
      return result;
    } catch (error) {
      if (error?.code === 'PRIVATE_INVALID_CREDENTIALS') {
        failures = Math.min(failures + 1, 8);
        retryUntil = now() + Math.min(30000, 250 * 2 ** (failures - 1));
      }
      throw fault(SAFE_CODES.has(error?.code) ? error.code : 'PRIVATE_STORAGE_ERROR');
    } finally {
      busy = false;
    }
  }

  function existing() {
    if (!configured()) throw fault('PRIVATE_NOT_CONFIGURED');
    return readExisting(vault);
  }

  function checkedDatabase(store, key, readonly) {
    let conn;
    try {
      conn = openEncrypted(Driver, store.dbPath, key, false, readonly);
      validateDatabase(conn, store.metadata.libraryId);
      if (!readonly && pragma(conn, 'journal_mode = WAL') !== 'wal') {
        throw fault('PRIVATE_STORAGE_ERROR');
      }
      return conn;
    } catch (error) {
      conn?.close();
      throw fault(SAFE_CODES.has(error?.code) ? error.code : 'PRIVATE_STORE_DAMAGED');
    }
  }

  function enable(input) {
    return run(async (current) => {
      if (input?.adultConfirmed !== true) throw fault('PRIVATE_CONFIRMATION_REQUIRED');
      const { password } = input;
      validatePassword(password);
      if (configured()) throw fault('PRIVATE_ALREADY_CONFIGURED');

      const anchor = rootAnchor(root);
      const key = randomBytes(32);
      const libraryId = randomUUID();
      const recoveryCode = recoveryPhrase();
      let staged;
      try {
        const metadata = await createMetadata(safeStorage, key, password, libraryId, recoveryCode);
        current();
        if (rootAnchor(root) !== anchor) throw fault('PRIVATE_STORE_DAMAGED');
        fs.mkdirSync(root, { recursive: true, mode: 0o700 });
        if (configured()) throw fault('PRIVATE_ALREADY_CONFIGURED');
        staged = fs.mkdtempSync(path.join(root, '.vault-'));
        seedDatabase(Driver, path.join(staged, DATABASE), key, libraryId);
        writeNew(path.join(staged, CREDENTIALS), metadata);
        if (configured()) throw fault('PRIVATE_ALREADY_CONFIGURED');
        fs.renameSync(staged, vault);
        staged = undefined;
        return { recoveryCode };
      } finally {
        key.fill(0);
        if (staged) {
          for (const name of fs.readdirSync(staged)) fs.unlinkSync(path.join(staged, name));
          fs.rmdirSync(staged);
        }
      }
    });
  }

  async function unlock(input) {
    // Re-authentication must also revoke any previously open session.
    if (database) close();
    return run(async (current) => {
      const { password } = input || {};
      validatePassword(password);
      const store = existing();
      const key = await unlockKey(safeStorage, store.metadata, password);
      try {
        current();
        rootAnchor(root);
        const checked = recheck(vault, store);
        database = checkedDatabase(checked, key, false);
        databaseIdentity = checked.identities[2];
        return { libraryId: store.metadata.libraryId };
      } finally {
        key.fill(0);
      }
    }, true);
  }

  function credentialsOperation(input, action) {
    return run(async (current) => {
      const { password, newPassword, recoveryCode } = input || {};
      if (action !== 'verify') validatePassword(newPassword);
      if (action === 'change') validatePassword(password);
      const store = existing();
      const key = await (action === 'change'
        ? unlockKey(safeStorage, store.metadata, password)
        : recoverKey(store.metadata, recoveryCode));
      try {
        current();
        rootAnchor(root);
        checkedDatabase(recheck(vault, store), key, true).close();
        if (action !== 'verify') {
          const verified = readExisting(vault);
          const device = await createDeviceEnvelope(safeStorage, key, newPassword, store.metadata.libraryId);
          current();
          rootAnchor(root);
          replaceCredentials(recheck(vault, verified), device);
          close();
        }
        return { ok: true };
      } finally {
        key.fill(0);
      }
    });
  }

  function withDatabase(fn) {
    if (busy) throw fault('PRIVATE_BUSY');
    if (!database) throw fault('PRIVATE_LOCKED');
    if (typeof fn !== 'function' || types.isAsyncFunction(fn)) throw fault('PRIVATE_INVALID_INPUT');
    try {
      const result = fn(database);
      if (result && typeof result.then === 'function') {
        Promise.resolve(result).catch(() => {});
        close();
        throw fault('PRIVATE_INVALID_INPUT');
      }
      return result;
    } catch (error) {
      throw fault(SAFE_CODES.has(error?.code) ? error.code : 'PRIVATE_STORAGE_ERROR');
    }
  }

  async function withFreshKey(directory, input, operation, current) {
    rootAnchor(root);
    const entry = readExisting(directory);
    if (input.recoveryCode === undefined) validatePassword(input.password);
    const key = await (input.recoveryCode === undefined
      ? unlockKey(safeStorage, entry.metadata, input.password)
      : recoverKey(entry.metadata, input.recoveryCode));
    try {
      current();
      rootAnchor(root);
      return await operation(recheck(directory, entry), key);
    } finally {
      key.fill(0);
    }
  }

  async function checkpoint(entry, key, verify, current) {
    const liveConnection = entry.dbPath === path.join(vault, DATABASE) ? database : undefined;
    if (liveConnection && databaseIdentity !== entry.identities[2]) throw fault('PRIVATE_STORE_DAMAGED');
    const connection = liveConnection || checkedDatabase(entry, key, false);
    try {
      validateDatabase(connection, entry.metadata.libraryId);
      if (verify) await verify(connection, entry.metadata.libraryId);
      current();
      const [result] = connection.pragma('wal_checkpoint(TRUNCATE)');
      if (result?.busy !== 0 || result.log !== 0 || result.checkpointed !== 0) {
        throw fault('PRIVATE_BUSY');
      }
    } finally {
      if (connection === database) closeConnection();
      else if (connection.open) connection.close();
    }
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (statIfPresent(entry.dbPath + suffix)) throw fault('PRIVATE_BUSY');
    }
  }

  async function prepareRestored(directory, key, newPassword, verify, current) {
    const entry = readExisting(directory);
    await checkpoint(entry, key, verify, current);
    if (newPassword !== undefined) {
      validatePassword(newPassword);
      const checked = readExisting(directory);
      const device = await createDeviceEnvelope(safeStorage, key, newPassword, checked.metadata.libraryId);
      current();
      rootAnchor(root);
      replaceCredentials(recheck(directory, checked), device);
    }
  }

  async function runMaintenance(operation) {
    if (!beginBackupMaintenance) return run((current) => operation(current, false));
    if (backupAdmissionFailed) throw fault('PRIVATE_STORAGE_ERROR');
    if (backupAdmissionPending || busy) throw fault('PRIVATE_BUSY');
    const started = generation;
    backupAdmissionPending = true;
    let release;
    try {
      try {
        release = await beginBackupMaintenance();
      } catch {
        throw fault('PRIVATE_STORAGE_ERROR');
      }
      if (typeof release !== 'function') throw fault('PRIVATE_STORAGE_ERROR');
      if (generation !== started) throw fault('PRIVATE_LOCKED');
      return await run((current) => operation(current, true));
    } finally {
      backupAdmissionPending = false;
      // A trusted release failure must not turn an already committed restore into a retry.
      if (typeof release === 'function') {
        try {
          release();
        } catch {
          backupAdmissionFailed = true;
        }
      }
    }
  }

  const backup = bindPrivateBackup({ root, vault, previous, run, runMaintenance, withFreshKey,
    checkpoint, prepareRestored, rootAnchor, available });

  return { status, enable, unlock, close, withDatabase, backup,
    changePassword: (input) => credentialsOperation(input, 'change'),
    recover: (input) => credentialsOperation(input, 'recover'),
    verifyRecovery: (input) => credentialsOperation(input, 'verify') };
}

module.exports = { createPrivateStore };
