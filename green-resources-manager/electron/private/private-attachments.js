'use strict';

const { createAttachmentStorage, MAX_ATTACHMENT_SIZE } = require('./managed-media');

function createPrivateAttachments(options) {
  const storage = createAttachmentStorage(options);
  return {
    ...storage,
    ingest(input) {
      return storage.ingest({ ...input });
    },
  };
}

module.exports = { createPrivateAttachments, MAX_ATTACHMENT_SIZE };
