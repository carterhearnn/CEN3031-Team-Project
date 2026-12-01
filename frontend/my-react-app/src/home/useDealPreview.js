import { useEffect } from "react";
import { loadDealPreview } from "../features/deal-discussions/integration.js";

// Rows share this cache and queue so a long list only loads three previews at a time.
const previews = new Map();
const queue = [];
let running = 0;

function trimCache() {
  for (const [url, entry] of previews) {
    if (previews.size <= 100) break;
    // Keep pending entries so another row can join the same request.
    if (!entry.pending) previews.delete(url);
  }
}

function runQueue() {
  while (running < 3 && queue.length) {
    const entry = queue.shift();
    if (entry.controller.signal.aborted) {
      // The last row can disappear before this request gets its turn.
      if (previews.get(entry.url) === entry) previews.delete(entry.url);
      entry.resolve(null);
      continue;
    }
    running++;
    loadDealPreview(entry.url, { signal: entry.controller.signal })
      .then((data) => {
        entry.data = data;
        // Let partial results expire sooner so a later request can fill in missing fields.
        const complete = data.title && data.price != null && data.image;
        entry.expires = Date.now() + (complete ? 5 * 60 * 1000 : 60000);
      })
      .catch(() => {
        entry.data = null;
        entry.expires = entry.controller.signal.aborted ? 0 : Date.now() + 30000;
      })
      .finally(() => {
        entry.pending = false;
        entry.resolve(entry.data);
        running--;
        if (entry.controller.signal.aborted && previews.get(entry.url) === entry) previews.delete(entry.url);
        trimCache();
        runQueue();
      });
  }
}

function subscribe(url) {
  let entry = previews.get(url);
  if (entry && !entry.pending && entry.expires > Date.now()) {
    return { promise: Promise.resolve(entry.data), release() {} };
  }
  // Reuse the promise if another row is already loading this link.
  if (!entry?.pending || entry.controller.signal.aborted) {
    entry = { url, controller: new AbortController(), subscribers: 0, data: null, pending: true };
    entry.promise = new Promise((resolve) => { entry.resolve = resolve; });
    previews.set(url, entry);
    queue.push(entry);
  }
  entry.subscribers++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.subscribers--;
    // A different row may still be waiting for this result.
    if (!entry.subscribers && entry.pending) entry.controller.abort();
  };
  runQueue();
  return { promise: entry.promise, release };
}

export function useDealPreview(link, enabled, element, onPreview) {
  useEffect(() => {
    if (!link || !enabled) return;
    let active = true;
    let subscription;
    let observer;
    const start = () => {
      if (subscription) return;
      subscription = subscribe(link);
      subscription.promise.then((data) => { if (active) onPreview(link, data); });
    };
    if (typeof IntersectionObserver === "function" && element.current) {
      // Start just before the row scrolls into view.
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          start();
        }
      }, { rootMargin: "180px" });
      observer.observe(element.current);
    } else start();
    return () => {
      // Filtering can remove a row while its preview is still loading.
      active = false;
      observer?.disconnect();
      subscription?.release();
    };
  }, [link, enabled, element, onPreview]);
}
