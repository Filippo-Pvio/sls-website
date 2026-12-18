// Vercel may expose parsed JSON, raw text, bytes or a Node request stream.
// Reject unsupported or oversized requests without logging their contents.
export async function metaJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers?.['content-type']||'')) return null;
  try {
    let value = req.body;
    if (value === undefined && req[Symbol.asyncIterator]) {
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk);
        if (size > 400) return null;
        parts.push(Buffer.from(chunk));
      }
      value = Buffer.concat(parts);
    }
    const raw = Buffer.isBuffer(value) ? value.toString('utf8') :
      typeof value === 'string' ? value : JSON.stringify(value);
    if (!raw || Buffer.byteLength(raw)>400) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}
