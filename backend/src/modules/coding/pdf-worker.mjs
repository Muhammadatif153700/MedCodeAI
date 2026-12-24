// Parse only in-memory data. Never render pages, follow links or evaluate document actions.
globalThis.fetch = async () => { throw Error('External resources disabled'); };

async function read(bytes, getDocument) {
  const task = getDocument({
    data: new Uint8Array(bytes), stopAtErrors: true, verbosity: 0,
    enableXfa: false, useWasm: false, useWorkerFetch: false, useSystemFonts: false,
    disableFontFace: true, maxImageSize: 0, disableAutoFetch: true, disableStream: true,
  });
  const doc = await task.promise;
  if (doc.numPages < 1 || doc.numPages > 20) return { error: 'PDF_LIMIT' };
  if ((await doc.getMetadata()).info.EncryptFilterName) return { error: 'PDF_ENCRYPTED' };
  let text = '';
  let items = 0;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    let content = '';
    const stream = page.streamTextContent();
    // On limits the parent terminates this process; don't race PDF.js by cancelling mid-chunk.
    for await (const chunk of stream.values({ preventCancel: true })) {
      for (const item of chunk.items) {
        if (++items > 50000) return { error: 'PDF_LIMIT' };
        content += item.str + (item.hasEOL ? '\n' : '');
        if (content.length + text.length > 40000) return { error: 'PDF_LIMIT' };
      }
    }
    page.cleanup();
    if (!/[\p{L}\p{N}]/u.test(content) || /[\0\uFFFD]/.test(content)) return { error: 'PDF_NO_TEXT' };
    text += (i > 1 ? '\n' : '') + content.trim();
  }
  return text.length <= 40000 ? { text } : { error: 'PDF_LIMIT' };
}

process.once('message', async bytes => {
  // Complement the V8 heap limit with a sampled resident-memory check for binary buffers.
  const monitor = setInterval(() => {
    if (process.memoryUsage.rss() > 256 * 1024 * 1024) process.send({ error: 'PDF_LIMIT' });
  }, 100);
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    process.send(await read(bytes, getDocument));
  } catch (err) {
    const error = err.name === 'PasswordException' ? 'PDF_ENCRYPTED'
      : err.code === 'ERR_MODULE_NOT_FOUND' ? 'PDF_UNAVAILABLE' : 'INVALID_PDF';
    process.send({ error });
  } finally {
    clearInterval(monitor);
  }
});
