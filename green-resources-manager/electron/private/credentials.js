'use strict';

const { createCipheriv, createDecipheriv, randomBytes, scrypt } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);
const VERSION = 1;
const KEY_BYTES = 32;
const KDF_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };

function fault(code) {
  return Object.assign(new Error(code), { code });
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 1024 ||
      !password.isWellFormed()) {
    throw fault('PRIVATE_INVALID_INPUT');
  }
}

function decode(value, length) {
  if (typeof value !== 'string') throw fault('PRIVATE_STORE_DAMAGED');
  const bytes = Buffer.from(value, 'base64url');
  if ((length === undefined ? !bytes.length : bytes.length !== length) ||
      bytes.toString('base64url') !== value) {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
  return bytes;
}

function envelopeParts(envelope) {
  return {
    salt: decode(envelope?.salt, 16),
    iv: decode(envelope?.iv, 12),
    tag: decode(envelope?.tag, 16),
    ciphertext: decode(envelope?.ciphertext, KEY_BYTES)
  };
}

function readMetadata(bytes) {
  try {
    const value = JSON.parse(bytes);
    if (value.version !== VERSION ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.libraryId)) {
      throw fault('PRIVATE_STORE_DAMAGED');
    }
    envelopeParts(value.recovery);
    decode(value.device);
    return value;
  } catch {
    throw fault('PRIVATE_STORE_DAMAGED');
  }
}

function aad(libraryId, purpose) {
  return Buffer.from(JSON.stringify(['myhub-private', VERSION, libraryId, purpose]));
}

async function wrap(key, secret, libraryId, purpose) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await derive(secret, salt, KEY_BYTES, KDF_OPTIONS);
  try {
    const cipher = createCipheriv('aes-256-gcm', wrappingKey, iv);
    cipher.setAAD(aad(libraryId, purpose));
    const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
    return {
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      ciphertext: ciphertext.toString('base64url')
    };
  } finally {
    wrappingKey.fill(0);
  }
}

async function unwrap(envelope, secret, libraryId, purpose) {
  const { salt, iv, tag, ciphertext } = envelopeParts(envelope);
  const wrappingKey = await derive(secret, salt, KEY_BYTES, KDF_OPTIONS);
  let candidate;
  try {
    const decipher = createDecipheriv('aes-256-gcm', wrappingKey, iv);
    decipher.setAAD(aad(libraryId, purpose));
    decipher.setAuthTag(tag);
    candidate = decipher.update(ciphertext);
    decipher.final();
    const key = candidate;
    candidate = undefined;
    return key;
  } catch {
    throw fault('PRIVATE_INVALID_CREDENTIALS');
  } finally {
    candidate?.fill(0);
    wrappingKey.fill(0);
  }
}

const recoveryPhrase = () => randomBytes(KEY_BYTES).toString('base64url');

async function recoverKey(metadata, recoveryCode) {
  let secret;
  try {
    secret = decode(recoveryCode, KEY_BYTES);
  } catch {
    throw fault('PRIVATE_INVALID_CREDENTIALS');
  }
  try {
    return await unwrap(metadata.recovery, secret, metadata.libraryId, 'recovery');
  } finally {
    secret.fill(0);
  }
}

async function createDeviceEnvelope(safeStorage, key, password, libraryId) {
  const envelope = await wrap(key, password, libraryId, 'password');
  return safeStorage.encryptString(JSON.stringify(envelope)).toString('base64url');
}

async function unlockKey(safeStorage, metadata, password) {
  let envelope;
  try {
    envelope = JSON.parse(safeStorage.decryptString(decode(metadata.device)));
  } catch {
    throw fault('PRIVATE_INVALID_CREDENTIALS');
  }
  return unwrap(envelope, password, metadata.libraryId, 'password');
}

async function createMetadata(safeStorage, key, password, libraryId, recoveryCode) {
  const secret = decode(recoveryCode, KEY_BYTES);
  try {
    const recovery = await wrap(key, secret, libraryId, 'recovery');
    const device = await createDeviceEnvelope(safeStorage, key, password, libraryId);
    return { version: VERSION, libraryId, device, recovery };
  } finally {
    secret.fill(0);
  }
}

module.exports = { fault, validatePassword, readMetadata, recoveryPhrase, recoverKey,
  createDeviceEnvelope, unlockKey, createMetadata };
