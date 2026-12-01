import { externalUrl } from "./deals.js";

// Skip placeholder titles so a later preview can supply the real product name.
export function productTitle(value, link) {
  if (typeof value !== "string" || externalUrl(value)) return "";
  const title = value.trim();
  const host = link ? new URL(link).hostname.replace(/^www\./, "") : "";
  if (!title || title.toLowerCase() === host || /^deal from\s+\S+$/i.test(title)) return "";
  return title;
}

function titleFromSlug(segment) {
  try {
    const words = decodeURIComponent(segment || "").replace(/\.jsp$/i, "").replace(/[-_]+/g, " ").trim();
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'()+,]+$/u.test(words) || !/\p{L}{3}/u.test(words) || !words.includes(" ")) return "";
    return words[0].toUpperCase() + words.slice(1);
  } catch {
    return "";
  }
}

// Work from the retailer's URL when the product page has no usable title.
export function productLinkTitle(link) {
  if (!link) return "Deal details";
  const { hostname, pathname } = new URL(link);
  const host = hostname.replace(/^(www|m|smile)\./, "");
  const segments = pathname.split("/").filter(Boolean);
  if (/^amazon\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/.test(host)) {
    const item = /^\/(?:([^/]+)\/)?(?:dp|gp\/product|gp\/aw\/d)\/([a-z0-9]{10})(?:\/|$)/i.exec(pathname);
    if (item) return titleFromSlug(item[1]) || `Amazon item ${item[2].toUpperCase()}`;
    return "Amazon listing";
  }
  if (host === "kohls.com" && /^prd-\d+$/.test(segments[1] || "")) {
    return titleFromSlug(segments[2]) || "Kohl’s listing";
  }
  return titleFromSlug(segments[0]) || titleFromSlug(segments[1]) || `${host} listing`;
}

export async function fetchProductPreview(link, { signal } = {}) {
  const url = externalUrl(link);
  if (!url) throw new Error("Enter an http or https product link.");
  // Both the page and the timeout can stop the same request.
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 12000);
  try {
    const response = await fetch(`/api/deal-preview?url=${encodeURIComponent(url)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Thumbnail unavailable.");
    const data = await response.json();
    return { ...data, image: externalUrl(data.image) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

// Keep only the fields the submission can save. A missing price stays absent.
export function productFields(preview) {
  const fields = {};
  const image = externalUrl(preview?.image);
  if (image) fields.imageUrl = image;
  if (typeof preview?.title === "string" && preview.title.trim()) fields.title = preview.title.trim();
  if (typeof preview?.description === "string" && preview.description.trim()) fields.description = preview.description.trim();
  if (preview?.price !== null && preview?.price !== undefined && preview?.price !== "" &&
    Number.isFinite(Number(preview.price)) && Number(preview.price) >= 0) {
    fields.price = Number(preview.price);
    if (typeof preview.currency === "string") fields.currency = preview.currency;
  }
  return fields;
}
