// Keep a separate discussion for each listing, including the sample page.
export const storageKey = (dealId) => `gatorbyte:comment-preview:v1:${dealId}`;

export const MAX_COMMENT_LENGTH = 2000;

// Comment text is typed by the viewer and persisted to localStorage, so clean
// it before storing: keep printable text, tabs and newlines; drop other
// control characters; cap the length the composer allows.
export function sanitizeCommentBody(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/[^\P{Cc}\t\n]/gu, "")
    .trim()
    .slice(0, MAX_COMMENT_LENGTH);
}

const legacySampleIds = new Set(["sample-taylor", "sample-morgan"]);

function readVotes(comment) {
  if (Number.isInteger(comment.score) && [-1, 0, 1].includes(comment.vote)) {
    return { score: comment.score, vote: comment.vote };
  }
  // The previous likes count excluded the current viewer's like.
  if (Number.isInteger(comment.likes) && comment.likes >= 0 && typeof comment.liked === "boolean") {
    return { score: comment.likes + Number(comment.liked), vote: Number(comment.liked) };
  }
  return null;
}

export function toggleCommentVote(comment, direction) {
  // Clicking the same arrow clears the vote. Switching arrows first removes
  // the old vote's contribution to the score.
  const vote = comment.vote === direction ? 0 : direction;
  return { score: comment.score + vote - comment.vote, vote };
}

export function withoutDeletedComments(comments) {
  const deletedParents = new Map();
  for (const comment of comments) {
    if (comment.deleted) deletedParents.set(comment.id, comment.parentId);
  }
  if (!deletedParents.size) return comments;

  return comments.filter((comment) => !comment.deleted).map((comment) => {
    let parentId = comment.parentId;
    if (!deletedParents.has(parentId)) return comment;

    // Move a reply to the nearest surviving ancestor, or to the top level.
    const visited = new Set([comment.id]);
    while (deletedParents.has(parentId) && !visited.has(parentId)) {
      visited.add(parentId);
      parentId = deletedParents.get(parentId);
    }
    return { ...comment, parentId: visited.has(parentId) ? null : parentId };
  });
}

export function loadComments(dealId) {
  try {
    const stored = localStorage.getItem(storageKey(dealId));
    if (stored === null) return [];
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    // Find every sample first so replies can be moved even if they appear earlier.
    const sampleIds = new Set(legacySampleIds);
    for (const item of parsed) {
      if (item?.sample === true) sampleIds.add(item.id);
    }
    // Browser storage may contain older shapes or duplicate IDs.
    const comments = [];
    const ids = new Set();
    for (const item of parsed) {
      if (!item || typeof item.id !== "string" || ids.has(item.id) || sampleIds.has(item.id)) continue;
      if (typeof item.body !== "string" || item.body.length > MAX_COMMENT_LENGTH ||
        typeof item.authorId !== "string" || typeof item.authorName !== "string" ||
        (item.parentId !== null && typeof item.parentId !== "string") ||
        !Number.isFinite(item.createdAt) || !Number.isFinite(new Date(item.createdAt).getTime()) ||
        typeof item.pinned !== "boolean" || typeof item.deleted !== "boolean") continue;
      const votes = readVotes(item);
      if (!votes) continue;
      ids.add(item.id);
      // Replies to the former sample threads become top-level comments.
      const migrated = { ...item, ...votes, body: sanitizeCommentBody(item.body), parentId: sampleIds.has(item.parentId) ? null : item.parentId };
      // Comments from before sign-in was required were all labeled "You",
      // which reads as the current viewer. Show them as a guest instead.
      if (migrated.authorId === "preview-you" && migrated.authorName === "You") migrated.authorName = "Guest";
      delete migrated.likes;
      delete migrated.liked;
      delete migrated.sample;
      comments.push(migrated);
    }
    return withoutDeletedComments(comments);
  } catch {
    // Treat unreadable browser data as an empty discussion.
    return [];
  }
}
