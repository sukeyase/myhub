'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const CANARY = 'PRIVATE_CANARY_7429';
const sqliteHeader = Buffer.from('SQLite format 3\0');
const [phase, root] = process.argv.slice(-2);
assert(['seed', 'cold-1', 'cold-2', 'missing'].includes(phase));
assert(path.isAbsolute(root) && fs.statSync(path.join(root, 'probe-owner')).isFile());

const report = { phase, pass: 0, runtime: process.versions.electron || 'node', checks: {} };
const secret = Buffer.alloc(32);
const store = path.join(root, 'store');
const live = path.join(store, 'private.db');
const snapshot = path.join(root, 'snapshot', 'private.db');
const restored = path.join(root, 'restored', 'private.db');
const ordinary = path.join(store, 'ordinary.db');
const temp = path.join(root, 'temp');
let check = 'runtime';

function step(name, operation) {
  check = name;
  operation();
  report.checks[name] = 1;
}

function readKey() {
  let consumed = 0;
  while (consumed < secret.length) {
    const length = fs.readSync(0, secret, consumed, secret.length - consumed, null);
    if (!length) throw new Error('key channel closed');
    consumed += length;
  }
  assert.equal(fs.readSync(0, Buffer.alloc(1), 0, 1, null), 0);
}

function pragma(db, value) {
  return db.pragma(value, { simple: true });
}

function openEncrypted(Database, filename, key, create = false, readonly = !create) {
  const db = new Database(filename, { fileMustExist: !create, readonly });
  try {
    db.pragma("cipher = 'chacha20'");
    db.key(key);
    assert.equal(db.prepare('SELECT sqlite3mc_version() AS version').get().version,
      'SQLite3 Multiple Ciphers 2.7.1');
    assert.equal(pragma(db, 'cipher'), 'chacha20');
    assert.equal(Number(pragma(db, 'hmac_check')), 1);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function withDatabase(db, operation) {
  try {
    return operation(db);
  } finally {
    db.close();
  }
}

function readRows(db) {
  assert.equal(pragma(db, 'integrity_check'), 'ok');
  assert.deepEqual(db.prepare('SELECT id, value FROM sample ORDER BY id').all(), [
    { id: 1, value: CANARY },
    { id: 2, value: CANARY.repeat(1024) }
  ]);
}

function rejectsRead(open) {
  assert.throws(() => withDatabase(open(), (db) => {
    db.prepare('SELECT value FROM sample').all();
  }), { code: /^SQLITE_(NOTADB|CORRUPT)(_|$)/ });
}

function cleanFile(filename, requireEncryptedHeader = false) {
  const bytes = fs.readFileSync(filename);
  assert(!bytes.includes(Buffer.from(CANARY)));
  assert(!bytes.includes(Buffer.from(CANARY, 'utf16le')));
  if (requireEncryptedHeader) {
    assert(bytes.length >= 4096);
    assert(!bytes.subarray(0, sqliteHeader.length).equals(sqliteHeader));
  }
  return bytes.length;
}

function controlledDisk() {
  for (const directory of [store, path.dirname(snapshot), path.dirname(restored), temp]) {
    for (const name of fs.readdirSync(directory, { withFileTypes: true })) {
      assert(name.isFile());
      cleanFile(path.join(directory, name.name));
    }
  }
}

function seed(Database) {
  withDatabase(openEncrypted(Database, live, secret, true), (db) => {
    step('wal-mode', () => {
      assert.equal(pragma(db, 'journal_mode = WAL'), 'wal');
      db.pragma('wal_autocheckpoint = 0');
      db.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    });
    step('transaction', () => {
      const insert = db.prepare('INSERT INTO sample VALUES (?, ?)');
      db.transaction(() => {
        insert.run(1, CANARY);
        insert.run(2, CANARY.repeat(1024));
      })();
      const rollback = new Error('synthetic rollback');
      assert.throws(db.transaction(() => {
        insert.run(3, CANARY);
        throw rollback;
      }), (error) => error === rollback);
      readRows(db);
    });
    step('memory-temp', () => {
      db.pragma('temp_store = MEMORY');
      assert.equal(pragma(db, 'temp_store'), 2);
      db.exec('CREATE TEMP TABLE temp_sample AS SELECT * FROM main.sample');
      assert.equal(db.prepare('SELECT value FROM temp_sample ORDER BY id').get().value, CANARY);
      assert.deepEqual(fs.readdirSync(temp), []);
    });
    step('live-wal', () => {
      const walBytes = cleanFile(live + '-wal');
      assert(walBytes > 32);
      withDatabase(openEncrypted(Database, live, secret), readRows);
      report.walBytes = walBytes;
      controlledDisk();
    });
    step('checkpoint', () => {
      const [checkpoint] = db.pragma('wal_checkpoint(TRUNCATE)');
      assert.deepEqual(checkpoint, { busy: 0, log: 0, checkpointed: 0 });
      report.databaseBytes = cleanFile(live, true);
    });
  });
  step('encrypted-snapshot', () => {
    for (const suffix of ['-wal', '-shm', '-journal']) assert(!fs.existsSync(live + suffix));
    fs.copyFileSync(live, snapshot, fs.constants.COPYFILE_EXCL);
    report.snapshotBytes = cleanFile(snapshot, true);
    const fd = fs.openSync(snapshot, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  });
}

function run() {
  let electron;
  try {
    if (process.versions.electron) {
      ({ app: electron } = require('electron'));
      electron.setPath('userData', path.join(root, 'profile'));
      electron.setPath('sessionData', path.join(root, 'profile'));
      electron.setPath('temp', temp);
      electron.setPath('crashDumps', path.join(root, 'crash'));
    }
    step('runtime', () => {
      assert.equal(process.platform, 'win32');
      assert.equal(process.arch, 'x64');
      if (electron) {
        assert(electron.isPackaged);
        assert.equal(process.versions.electron, '45.3.3');
        assert.equal(path.basename(__dirname), 'app.asar');
      }
    });
    step('private-stdin', readKey);
    const Plain = require('better-sqlite3/win32-x64');
    if (phase === 'missing') {
      step('physical-missing-driver-denial', () => {
        assert.throws(() => {
          const Encrypted = require('better-sqlite3-multiple-ciphers/win32-x64');
          withDatabase(openEncrypted(Encrypted, live, secret), readRows);
        }, { code: /^(MODULE_NOT_FOUND|ERR_DLOPEN_FAILED)$/ });
      });
    } else {
      const Encrypted = require('better-sqlite3-multiple-ciphers/win32-x64');
      step('package-identity', () => {
        assert.equal(require('better-sqlite3/package.json').version, '13.2.0');
        assert.equal(require('better-sqlite3-multiple-ciphers/package.json').version, '13.2.0');
      });
      if (phase === 'seed') {
        seed(Encrypted);
      } else {
        step('cold-live-read', () => withDatabase(openEncrypted(Encrypted, live, secret), readRows));
        if (phase === 'cold-1') {
          step('restore-copy', () => fs.copyFileSync(snapshot, restored, fs.constants.COPYFILE_EXCL));
        }
        step('cold-restored-read', () =>
          withDatabase(openEncrypted(Encrypted, restored, secret), readRows));
        step('denied-reads', () => {
          const wrongKey = randomBytes(32);
          try {
            for (const filename of [live, snapshot, restored]) {
              rejectsRead(() => openEncrypted(Encrypted, filename, wrongKey));
              rejectsRead(() => new Plain(filename, { readonly: true, fileMustExist: true }));
            }
          } finally {
            wrongKey.fill(0);
          }
        });
        if (phase === 'cold-1') {
          step('corrupt-denial', () => {
            const corrupt = path.join(store, 'corrupt.db');
            fs.copyFileSync(snapshot, corrupt, fs.constants.COPYFILE_EXCL);
            const fd = fs.openSync(corrupt, 'r+');
            try {
              fs.writeSync(fd, Buffer.alloc(4096), 0, 4096, 0);
            } finally {
              fs.closeSync(fd);
            }
            rejectsRead(() => openEncrypted(Encrypted, corrupt, secret));
          });
        }
      }
    }
    step('ordinary-library', () => {
      const options = { fileMustExist: phase !== 'seed' };
      withDatabase(new Plain(ordinary, options), (db) => {
        if (phase === 'seed') db.exec('CREATE TABLE plain_sample (value INTEGER NOT NULL)');
        db.prepare('INSERT INTO plain_sample VALUES (1)').run();
        const count = db.prepare('SELECT count(*) AS count FROM plain_sample').get().count;
        assert.equal(count, ['seed', 'cold-1', 'cold-2', 'missing'].indexOf(phase) + 1);
      });
      assert(fs.readFileSync(ordinary).subarray(0, sqliteHeader.length).equals(sqliteHeader));
    });
    step('controlled-disk-scan', controlledDisk);
    report.pass = 1;
  } catch (error) {
    report.failed = check;
    if (/^SQLITE_[A-Z_]+$/.test(error.code)) report.sqliteCode = error.code;
  } finally {
    secret.fill(0);
    fs.writeFileSync(path.join(root, phase + '.json'), JSON.stringify(report) + '\n', { flag: 'wx' });
  }
  if (electron) electron.exit(report.pass ? 0 : 1);
  else process.exitCode = report.pass ? 0 : 1;
}

run();
