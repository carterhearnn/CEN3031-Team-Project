import { useEffect, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase.js";
import { normalizeRole, USER } from "./roles.js";

// The name shown for an account in the header and on comments.
export function accountName(user, profile) {
  for (const name of [profile?.username, profile?.name, profile?.displayName, user?.displayName]) {
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return "Signed in";
}

export function useAccount() {
  const [account, setAccount] = useState({ user: null, profile: null, role: USER, loading: true, error: "" });

  useEffect(() => {
    let active = true;
    let generation = 0;
    let unsubscribeProfile;
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      // Stop listening to the old profile as soon as the account changes.
      const current = ++generation;
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;
      if (!active) return;
      setAccount({ user, profile: null, role: USER, loading: Boolean(user), error: "" });
      if (!user) return;

      unsubscribeProfile = onSnapshot(doc(db, "users", user.uid), (snapshot) => {
        // A late snapshot from the previous account could carry the wrong role.
        if (!active || current !== generation) return;
        const profile = snapshot.exists() ? snapshot.data() : null;
        setAccount({ user, profile, role: normalizeRole(profile), loading: false, error: "" });
      }, () => {
        if (active && current === generation) setAccount({
          user, profile: null, role: USER, loading: false,
          error: "Couldn't load your account permissions. Reload the page to try again.",
        });
      });
    }, () => {
      generation++;
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;
      if (active) setAccount({
        user: null, profile: null, role: USER, loading: false,
        error: "Couldn't check your sign-in status. Reload the page to try again.",
      });
    });

    return () => {
      active = false;
      generation++;
      unsubscribeProfile?.();
      unsubscribeAuth();
    };
  }, []);

  return account;
}
