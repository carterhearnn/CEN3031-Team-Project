import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebase.js";
import { useAccount } from "../login/useAccount.js";

const loading = { deals: [], status: "loading", error: "" };
const signedOut = { deals: [], status: "signed-out", error: "" };

export function useMySubmissions() {
  const account = useAccount();
  const { user } = account;
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!user) return;

    // Match the Firebase UID saved with the deal. Review changes come in live.
    const submissions = query(collection(db, "deals"), where("userID", "==", user.uid));
    let active = true;
    const unsubscribe = onSnapshot(submissions, (snapshot) => {
      if (!active) return;
      setResult({ user, value: {
        deals: snapshot.docs.map((document) => ({ ...document.data(), id: document.id })),
        status: "ready",
        error: "",
      } });
    }, () => {
      if (!active) return;
      setResult({ user, value: {
        deals: [],
        status: "error",
        error: "Couldn't load your submissions. Refresh to try again.",
      } });
    });
    return () => { active = false; unsubscribe(); };
  }, [user]);

  // Hide the previous account's results while the next account is loading.
  if (user) return result?.user === user ? result.value : loading;
  if (account.loading) return loading;
  if (account.error) return { deals: [], status: "error", error: account.error };
  return signedOut;
}
