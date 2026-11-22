// In-memory stand-in for an R2 bucket binding (only what the Worker uses).
export class MockR2 {
  constructor() { this.objects = new Map(); }
  async head(key) {
    const o = this.objects.get(key);
    return o ? { key, customMetadata: o.customMetadata } : null;
  }
  async get(key) {
    const o = this.objects.get(key);
    return o ? { key, customMetadata: o.customMetadata, text: async () => o.body } : null;
  }
  async put(key, body, opts = {}) {
    this.objects.set(key, { body: String(body), customMetadata: opts.customMetadata || {} });
  }
  async delete(key) { this.objects.delete(key); }
  async list({ prefix = "", cursor } = {}) {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? +cursor : 0;
    const page = keys.slice(start, start + 2); // tiny pages to exercise pagination
    const next = start + page.length;
    return { objects: page.map((key) => ({ key })), truncated: next < keys.length, cursor: String(next) };
  }
}
