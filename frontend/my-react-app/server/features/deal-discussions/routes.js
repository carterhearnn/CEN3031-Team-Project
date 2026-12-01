// Keep the public URLs stable while this feature uses a separate HTML entry.
export function isDealDiscussionPath(pathname) {
  try {
    // Decode before matching so an encoded slash can't turn into part of a document ID.
    const path = decodeURIComponent(pathname)
    return /^\/preview\/deal\/?$/.test(path) || /^\/deals\/[^/]+\/?$/.test(path)
  } catch {
    return false
  }
}
