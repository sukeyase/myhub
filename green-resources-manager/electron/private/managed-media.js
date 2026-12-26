const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');

const BLOCK_SIZE = 1024 * 1024;
const TAG_SIZE = 16;
const MAX_ATTACHMENT_SIZE = 16 * BLOCK_SIZE;
const ATTACHMENT_KINDS = new Set(['cover', 'subtitle']);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const READ_ONLY = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS private_managed_media (
    object_id TEXT PRIMARY KEY,
    library_id TEXT NOT NULL,
    byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
    file_key BLOB NOT NULL CHECK (length(file_key) = 32),
    import_pending INTEGER NOT NULL DEFAULT 0 CHECK (import_pending IN (0, 1)),
    ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
    attached INTEGER NOT NULL DEFAULT 0 CHECK (attached IN (0, 1))
  )
`;

const ATTACHMENT_SCHEMA = `
  CREATE TABLE IF NOT EXISTS private_attachments (
    object_id TEXT PRIMARY KEY,
    library_id TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('cover', 'subtitle')),
    byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND ${MAX_ATTACHMENT_SIZE}),
    file_key BLOB NOT NULL CHECK (length(file_key) = 32),
    ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1))
  )
`;

function validAttachmentSize(size) {
  return Number.isSafeInteger(size) && size > 0 && size <= MAX_ATTACHMENT_SIZE;
}

function hasAttachmentOwner(db, libraryId, resourceId) {
  return typeof resourceId === 'string' && resourceId.length > 0 &&
    Boolean(db.prepare('SELECT 1 FROM private_resources WHERE id = ? AND library_id = ?').get(resourceId, libraryId));
}

function fault(code = 'PRIVATE_STORAGE_ERROR') {
  return Object.assign(new Error(code), { code });
}

function checkStat(stat) {
  if (!stat.isFile() || stat.nlink !== 1n) throw fault();
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.nlink === b.nlink;
}

function samePath(a, b) {
  return path.relative(a, b) === '';
}

function blockAuth(info, index, length) {
  // A fresh key is exclusive to one object. The block index never repeats for that key.
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(index), 4);
  const fields = info.attachment
    ? ['myhub-private-attachment-v1', info.libraryId, info.objectId, info.attachment.resource_id,
      info.attachment.kind, info.size, index, length]
    : ['myhub-private-media-v1', info.libraryId, info.objectId, info.size, index, length];
  const aad = Buffer.from(JSON.stringify(fields));
  return { nonce, aad };
}

function encryptedSize(size) {
  return size + Math.ceil(size / BLOCK_SIZE) * TAG_SIZE;
}

async function readExactly(file, buffer, position, checked) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await checked(() => file.read(buffer, offset, buffer.length - offset, position + offset));
    if (!bytesRead) throw fault();
    offset += bytesRead;
  }
}

async function writeExactly(file, buffer, position, checked) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await checked(() => file.write(buffer, offset, buffer.length - offset, position + offset));
    if (!bytesWritten) throw fault();
    offset += bytesWritten;
  }
}

function decryptBlock(info, index, key, encrypted) {
  const length = encrypted.length - TAG_SIZE;
  const { nonce, aad } = blockAuth(info, index, length);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(encrypted.subarray(length));
  const plain = decipher.update(encrypted.subarray(0, length));
  try {
    decipher.final();
    return plain;
  } catch (error) {
    plain.fill(0);
    throw error;
  }
}

function stageName(objectId) {
  return '.' + objectId + '.stage';
}

function createObjectStorage({ root, store, vaultDirectory }, isAttachment) {
  const table = isAttachment ? 'private_attachments' : 'private_managed_media';
  const schema = isAttachment ? ATTACHMENT_SCHEMA : SCHEMA;
  const privateRoot = path.resolve(root);
  const recoveryView = vaultDirectory !== undefined;
  if (recoveryView && (typeof vaultDirectory !== 'string' || !path.isAbsolute(vaultDirectory) ||
      !samePath(path.dirname(path.resolve(vaultDirectory)), privateRoot) ||
      !/^\.vault-(?:previous|restore-[0-9a-f-]+)$/i.test(path.basename(vaultDirectory)))) throw fault();
  const vault = recoveryView ? path.resolve(vaultDirectory) : path.join(privateRoot, 'vault');
  const directory = path.join(vault, isAttachment ? 'attachments' : 'media');
  const handles = new WeakMap();
  let imports = 0;
  const importWaiters = new Set();
  let generation = new AbortController();

  function guard({ assertCurrent, signal }, session = generation.signal) {
    if (typeof assertCurrent !== 'function') throw fault('PRIVATE_LOCKED');
    function check() {
      if (session.aborted || signal?.aborted) throw fault('PRIVATE_LOCKED');
      assertCurrent();
    }
    async function checked(operation) {
      check();
      const result = await operation();
      check();
      return result;
    }
    return { check, checked, session };
  }

  function database(libraryId, check, operation) {
    check();
    const result = store.withDatabase((db) => {
      if (typeof libraryId !== 'string' || !libraryId ||
          db.prepare('SELECT library_id FROM private_library WHERE singleton = 1').get()?.library_id !== libraryId) {
        throw fault('PRIVATE_LOCKED');
      }
      return operation(db);
    });
    return result;
  }

  function objectPath(objectId) {
    if (typeof objectId !== 'string' || !ID.test(objectId)) throw fault();
    return path.join(directory, objectId + '.bin');
  }

  function find(input, check, columns) {
    objectPath(input.objectId);
    return database(input.libraryId, check, (db) => {
      db.exec(schema);
      if (!isAttachment) {
        return db.prepare(`SELECT ${columns} FROM private_managed_media WHERE library_id = ? AND object_id = ? AND ready = 1`)
          .get(input.libraryId, input.objectId);
      }
      const attachment = db.prepare('SELECT resource_id, kind, byte_length FROM private_attachments WHERE library_id = ? AND object_id = ? AND ready = 1')
        .get(input.libraryId, input.objectId);
      if (!attachment || !ATTACHMENT_KINDS.has(attachment.kind) || !validAttachmentSize(attachment.byte_length) ||
          !hasAttachmentOwner(db, input.libraryId, attachment.resource_id)) throw fault();
      const projection = columns.replace(/\battached\b/g, '1 AS attached');
      return db.prepare(`SELECT ${projection}, resource_id, kind
        FROM private_attachments WHERE library_id = ? AND object_id = ? AND ready = 1`)
        .get(input.libraryId, input.objectId);
    });
  }

  async function ensureDirectory(check, checked) {
    if (!samePath(privateRoot, await checked(() => fsp.realpath(privateRoot)))) throw fault();
    for (const dir of [vault, directory]) {
      check();
      try {
        await fsp.mkdir(dir, { mode: 0o700 });
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
      }
      if (!(await checked(() => fsp.lstat(dir))).isDirectory() ||
          !samePath(dir, await checked(() => fsp.realpath(dir)))) throw fault();
    }
  }

  async function ingest(input) {
    if (recoveryView) throw fault();
    const { check, checked } = guard(input);
    let source;
    let staging;
    let stagingPath;
    let objectId;
    let published;
    let key;
    let committed = false;
    imports++;
    try {
      database(input.libraryId, check, (db) => {
        db.exec(schema);
        if (isAttachment && (!ATTACHMENT_KINDS.has(input.kind) ||
            !hasAttachmentOwner(db, input.libraryId, input.resourceId))) throw fault();
      });
      if (typeof input.sourcePath !== 'string' || !path.isAbsolute(input.sourcePath)) throw fault();
      const sourcePath = path.resolve(input.sourcePath);
      const rel = path.relative(privateRoot, sourcePath);
      if (!rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))) throw fault();
      await ensureDirectory(check, checked);
      const first = await checked(() => fsp.lstat(sourcePath, { bigint: true }));
      checkStat(first);
      if (!samePath(await checked(() => fsp.realpath(sourcePath)), sourcePath)) throw fault();
      check();
      source = await fsp.open(sourcePath, READ_ONLY);
      const opened = await checked(() => source.stat({ bigint: true }));
      if (!sameFile(first, opened) || opened.size > BigInt(Number.MAX_SAFE_INTEGER)) throw fault();
      const size = Number(opened.size);
      if (isAttachment && !validAttachmentSize(size)) throw fault();
      const outputSize = encryptedSize(size);
      if (!Number.isSafeInteger(outputSize)) throw fault();
      const space = await checked(() => fsp.statfs(directory, { bigint: true }));
      if (space.bavail * space.bsize < BigInt(outputSize)) throw fault();

      objectId = randomUUID();
      const attachment = isAttachment ? { resource_id: input.resourceId, kind: input.kind } : undefined;
      const info = { objectId, size, libraryId: input.libraryId, attachment };
      key = randomBytes(32);
      database(input.libraryId, check, (db) => {
        if (attachment) {
          db.prepare('INSERT INTO private_attachments (object_id, library_id, resource_id, kind, byte_length, file_key) VALUES (?, ?, ?, ?, ?, ?)')
            .run(objectId, info.libraryId, attachment.resource_id, attachment.kind, size, key);
        } else {
          db.prepare('INSERT INTO private_managed_media (object_id, library_id, byte_length, file_key, import_pending) VALUES (?, ?, ?, ?, ?)')
            .run(objectId, input.libraryId, size, key, input.purpose === 'import' ? 1 : 0);
        }
      });
      const candidate = path.join(directory, stageName(objectId));
      check();
      staging = await fsp.open(candidate, 'wx+', 0o600);
      stagingPath = candidate;
      check();
      for (let offset = 0, index = 0; offset < size; offset += BLOCK_SIZE, index++) {
        const length = Math.min(BLOCK_SIZE, size - offset);
        const plain = Buffer.alloc(length);
        try {
          await readExactly(source, plain, offset, checked);
          const { nonce, aad } = blockAuth(info, index, length);
          const cipher = createCipheriv('aes-256-gcm', key, nonce);
          cipher.setAAD(aad);
          const ciphertext = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
          await writeExactly(staging, ciphertext, index * (BLOCK_SIZE + TAG_SIZE), checked);
        } finally {
          plain.fill(0);
        }
      }

      await checked(() => staging.sync());
      const stagedStat = await checked(() => staging.stat({ bigint: true }));
      checkStat(stagedStat);
      if (stagedStat.size !== BigInt(outputSize)) throw fault();
      for (let offset = 0, index = 0; offset < size; offset += BLOCK_SIZE, index++) {
        const length = Math.min(BLOCK_SIZE, size - offset);
        const position = index * (BLOCK_SIZE + TAG_SIZE);
        const encrypted = Buffer.alloc(length + TAG_SIZE);
        const original = Buffer.alloc(length);
        let plain;
        try {
          await readExactly(staging, encrypted, position, checked);
          plain = decryptBlock(info, index, key, encrypted);
          await readExactly(source, original, offset, checked);
          if (!plain.equals(original)) throw fault();
        } finally {
          plain?.fill(0);
          original.fill(0);
        }
      }
      const stageAtClose = await checked(() => staging.stat({ bigint: true }));
      if (!sameFile(stagedStat, stageAtClose)) throw fault();
      await checked(() => staging.close());
      staging = undefined;
      const latest = await checked(() => fsp.lstat(sourcePath, { bigint: true }));
      const final = await checked(() => source.stat({ bigint: true }));
      if (!sameFile(first, latest) || !sameFile(first, final) ||
          !samePath(sourcePath, await checked(() => fsp.realpath(sourcePath)))) throw fault();
      await checked(() => source.close());
      source = undefined;

      const finalPath = objectPath(objectId);
      check();
      if (!samePath(directory, fs.realpathSync(directory)) ||
          !sameFile(stagedStat, fs.lstatSync(stagingPath, { bigint: true })) ||
          !sameFile(first, fs.lstatSync(sourcePath, { bigint: true }))) throw fault();
      // The destination is published exclusively after the data has been flushed.
      fs.linkSync(stagingPath, finalPath);
      published = finalPath;
      fs.unlinkSync(stagingPath);
      stagingPath = undefined;
      database(input.libraryId, check, (db) => {
        if (attachment && !hasAttachmentOwner(db, info.libraryId, attachment.resource_id)) throw fault();
        const result = db.prepare(`UPDATE ${table} SET ready = 1 WHERE object_id = ? AND library_id = ? AND ready = 0`)
          .run(objectId, input.libraryId);
        if (result.changes !== 1) throw fault();
      });
      committed = true;
      return { objectId, size };
    } catch {
      check();
      throw fault();
    } finally {
      key?.fill(0);
      if (staging) await staging.close().catch(() => {});
      if (source) await source.close().catch(() => {});
      if (objectId && !committed) {
        try {
          for (const ownedPath of [stagingPath, published]) {
            if (ownedPath) removeOwnedFile(ownedPath);
          }
          deleteInterrupted({ libraryId: input.libraryId, objectId }, check);
        } catch {
          // A lock or cleanup failure leaves the encrypted journal for the next open.
        }
      }
      imports--;
      if (!imports) {
        for (const resolve of importWaiters) resolve();
        importWaiters.clear();
      }
    }
  }

  function removeOwnedFile(filename) {
    try {
      if (!samePath(directory, fs.realpathSync(directory)) ||
          !fs.lstatSync(filename).isFile()) throw fault();
      fs.unlinkSync(filename);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw fault();
    }
  }

  function deleteInterrupted(input, check) {
    return database(input.libraryId, check, (db) => {
      db.prepare(`DELETE FROM ${table} WHERE library_id = ? AND object_id = ? AND ready = 0`)
        .run(input.libraryId, input.objectId);
    });
  }

  function hasReference(db, objectId) {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'private_resources'").get();
    return table && db.prepare('SELECT 1 FROM private_resources WHERE object_id = ? LIMIT 1').get(objectId);
  }

  function recoverInterrupted(input) {
    if (recoveryView) throw fault();
    const { check } = guard(input);
    if (imports) throw fault();
    return database(input.libraryId, check, (db) => {
      db.exec(schema);
      const pending = isAttachment ? 'ready = 0' : 'attached = 0 AND (ready = 0 OR import_pending = 1)';
      const candidates = db.prepare(`SELECT object_id FROM ${table} WHERE library_id = ? AND ${pending}`).all(input.libraryId);
      let removed = 0;
      for (const { object_id: objectId } of candidates) {
        check();
        if (!isAttachment && hasReference(db, objectId)) continue;
        const filename = objectPath(objectId);
        removeOwnedFile(path.join(directory, stageName(objectId)));
        removeOwnedFile(filename);
        db.prepare(`DELETE FROM ${table} WHERE library_id = ? AND object_id = ? AND ${pending}`)
          .run(input.libraryId, objectId);
        removed++;
      }
      return removed;
    });
  }

  function markAttached(input) {
    if (recoveryView) throw fault();
    const { check } = guard(input);
    objectPath(input.objectId);
    return database(input.libraryId, check, (db) => {
      db.exec(SCHEMA);
      const result = db.prepare('UPDATE private_managed_media SET attached = 1, import_pending = 0 WHERE library_id = ? AND object_id = ? AND ready = 1')
        .run(input.libraryId, input.objectId);
      if (result.changes !== 1) throw fault();
      return true;
    });
  }

  function discard(input) {
    if (recoveryView) throw fault();
    const { check } = guard(input);
    const filename = objectPath(input.objectId);
    return database(input.libraryId, check, (db) => {
      db.exec(SCHEMA);
      const pending = db.prepare('SELECT 1 FROM private_managed_media WHERE library_id = ? AND object_id = ? AND attached = 0 AND ready = 1')
        .get(input.libraryId, input.objectId);
      if (!pending || hasReference(db, input.objectId)) return false;
      db.prepare('UPDATE private_managed_media SET ready = 0 WHERE library_id = ? AND object_id = ?')
        .run(input.libraryId, input.objectId);
      removeOwnedFile(filename);
      db.prepare('DELETE FROM private_managed_media WHERE library_id = ? AND object_id = ? AND attached = 0 AND ready = 0')
        .run(input.libraryId, input.objectId);
      return true;
    });
  }

  function issueHandle(input) {
    if (recoveryView) throw fault();
    const { check, session } = guard(input);
    const info = { objectId: input.objectId, libraryId: input.libraryId, assertCurrent: input.assertCurrent };
    const row = find(info, check, 'attached');
    if (row?.attached !== 1) throw fault();
    const handle = Object.freeze(Object.create(null));
    handles.set(handle, { ...info, session, contentType: input.contentType });
    return handle;
  }

  async function readBlock(info, index, control, attachedOnly) {
    const { check, checked } = control;
    let file;
    let key;
    let plain;
    let authenticated = false;
    try {
      const row = find(info, check, 'byte_length, file_key, attached');
      key = row?.file_key;
      if (!key || row.byte_length !== info.size || (attachedOnly && row.attached !== 1)) throw fault();
      const filename = objectPath(info.objectId);
      if (!samePath(directory, await checked(() => fsp.realpath(directory)))) throw fault();
      const before = await checked(() => fsp.lstat(filename, { bigint: true }));
      checkStat(before);
      if (before.size !== BigInt(encryptedSize(info.size))) throw fault();
      check();
      file = await fsp.open(filename, READ_ONLY);
      if (!sameFile(before, await checked(() => file.stat({ bigint: true })))) throw fault();
      if (!info.size) return Buffer.alloc(0);
      if (!Number.isSafeInteger(index) || index < 0 || index >= Math.ceil(info.size / BLOCK_SIZE)) throw fault();
      const length = Math.min(BLOCK_SIZE, info.size - index * BLOCK_SIZE);
      const encrypted = Buffer.alloc(length + TAG_SIZE);
      await readExactly(file, encrypted, index * (BLOCK_SIZE + TAG_SIZE), checked);
      await checked(() => file.close());
      file = undefined;
      plain = decryptBlock({ ...info, attachment: isAttachment ? row : undefined }, index, key, encrypted);
      check();
      authenticated = true;
      return plain;
    } catch {
      check();
      throw fault();
    } finally {
      key?.fill(0);
      if (!authenticated) plain?.fill(0);
      if (file) await file.close().catch(() => {});
    }
  }

  function openHandle(handle, signal) {
    const info = handles.get(handle);
    if (!info) throw fault('PRIVATE_LOCKED');
    const control = guard({ ...info, signal }, info.session);
    const row = find(info, control.check, 'byte_length, attached');
    if (row?.attached !== 1) throw fault('PRIVATE_LOCKED');
    return {
      size: row.byte_length,
      contentType: info.contentType,
      signal: info.session,
      check: control.check,
      readBlock: (index) => readBlock({ ...info, size: row.byte_length }, index, control, true),
    };
  }

  function registeredSize(input, control = guard(input)) {
    const row = find(input, control.check, 'byte_length');
    if (!row) throw fault();
    return row.byte_length;
  }

  async function verifyObject(input) {
    const control = guard(input);
    const info = { libraryId: input.libraryId, objectId: input.objectId, size: registeredSize(input, control) };
    const blocks = Math.max(1, Math.ceil(info.size / BLOCK_SIZE));
    for (let index = 0; index < blocks; index++) {
      const block = await readBlock(info, index, control, false);
      block.fill(0);
      control.check();
    }
  }

  function drainImports() {
    if (!imports) return Promise.resolve();
    return new Promise((resolve) => importWaiters.add(resolve));
  }

  function revokeAll() {
    const previous = generation;
    generation = new AbortController();
    previous.abort();
  }

  if (isAttachment) {
    return { ingest, issueHandle, openHandle, registeredSize, verifyObject, recoverInterrupted, drainImports, revokeAll };
  }
  return { ingest, markAttached, discard, issueHandle, openHandle, verifyObject, recoverInterrupted, drainImports, revokeAll };
}

function createManagedMedia(options) {
  return createObjectStorage(options, false);
}

function createAttachmentStorage(options) {
  return createObjectStorage(options, true);
}

module.exports = { createManagedMedia, createAttachmentStorage, BLOCK_SIZE, MAX_ATTACHMENT_SIZE };
