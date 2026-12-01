import { useEffect, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../firebase.js";

// A deal can refer to a Firebase document ID or an older numeric user ID.
// Turn both into strings so deal rows can look up names in one place.
export function submitterKey(value) {
  if (typeof value === "string") return value.trim() || null;
  return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

export function buildSubmitterNames(documents) {
  const names = new Map();
  const users = documents.map((document) => {
    const user = document.data();
    const name = [user.username, user.name, user.displayName]
      .find((value) => typeof value === "string" && value.trim());
    return { id: document.id, userID: user.userID, name: name?.trim() };
  }).filter((user) => user.name);

  for (const user of users) {
    const key = submitterKey(user.id);
    if (key !== null) names.set(key, user.name);
  }
  // Explicit legacy user IDs take precedence over coincidentally matching document IDs.
  for (const user of users) {
    const key = submitterKey(user.userID);
    if (key !== null) names.set(key, user.name);
  }
  return names;
}

export function useSubmitters() {
  const [names, setNames] = useState(() => new Map());

  // Keep names current as profiles change. Rows can still show an unknown
  // submitter when a profile is missing or the lookup fails.
  useEffect(() => {
    let active = true;
    const unsubscribe = onSnapshot(collection(db, "users"), (snapshot) => {
      if (active) setNames(buildSubmitterNames(snapshot.docs));
    }, () => { if (active) setNames(new Map()); });
    return () => { active = false; unsubscribe(); };
  }, []);

  return names;
}
