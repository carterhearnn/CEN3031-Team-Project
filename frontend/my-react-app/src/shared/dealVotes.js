import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, increment, onSnapshot, runTransaction, Timestamp } from "firebase/firestore";
import { auth, db } from "../firebase.js";

const emptyVotes = new Map();

export function canVoteOnDeal(deal) {
  // Older approved deals may have a timestamp but no status field.
  return deal?.dateApproved instanceof Timestamp && deal.status !== "denied";
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function dealVoteCount(value) {
  return validCount(value) ? value : 0;
}

function voteMessage(error) {
  switch (error?.code) {
    case "permission-denied": return "Voting permissions are unavailable. Ask the site administrator to check them.";
    case "unavailable": return "Couldn't connect. Check your connection and try again.";
    case "unauthenticated": return "Log in to vote on this deal.";
    default: return !error?.code && error?.message ? error.message : "Couldn't save your vote. Please try again.";
  }
}

async function saveVote(uid, dealId, requested, accountIsCurrent) {
  // Keep one choice per account and deal. The listing holds the totals for the feed.
  const deal = doc(db, "deals", dealId);
  const vote = doc(db, "users", uid, "dealVotes", dealId);

  await runTransaction(db, async (transaction) => {
    // Firestore can retry this work, so check the account inside the transaction.
    if (!accountIsCurrent()) throw new Error("Your account changed. Please try again.");
    const [dealSnapshot, voteSnapshot] = await Promise.all([transaction.get(deal), transaction.get(vote)]);
    if (!accountIsCurrent()) throw new Error("Your account changed. Please try again.");
    if (!dealSnapshot.exists()) throw new Error("This listing is no longer available.");

    const data = dealSnapshot.data();
    if (!canVoteOnDeal(data)) throw new Error("Voting is available on approved deals.");
    const previous = voteSnapshot.exists() ? voteSnapshot.data().value : 0;
    const { upvotes = 0, downvotes = 0 } = data;
    if ((voteSnapshot.exists() && previous !== 1 && previous !== -1) || !validCount(upvotes) || !validCount(downvotes)) {
      throw new Error("This listing's votes need to be repaired before you can vote.");
    }

    // Clicking the current vote clears it. Switching sides changes both counters.
    const next = previous === requested ? 0 : requested;
    const upDelta = Number(next === 1) - Number(previous === 1);
    const downDelta = Number(next === -1) - Number(previous === -1);
    if (!validCount(upvotes + upDelta) || !validCount(downvotes + downDelta)) {
      throw new Error("This listing's votes need to be repaired before you can vote.");
    }

    // The choice and both counter changes have to reach Firestore together.
    transaction.update(deal, { upvotes: increment(upDelta), downvotes: increment(downDelta) });
    if (next === 0) transaction.delete(vote);
    else transaction.set(vote, { value: next });
  });
}

export function useDealVotes() {
  const lifecycle = useRef({ generation: 0 });
  const inFlight = useRef(new Set());
  const [session, setSession] = useState({ generation: 0, uid: null, status: "loading", votes: emptyVotes });
  const [actions, setActions] = useState({ generation: 0, byDeal: new Map() });

  useEffect(() => {
    const epoch = lifecycle.current;
    let active = true;
    let unsubscribeVotes;
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      // Each sign-in gets its own listener and UI state.
      const current = ++epoch.generation;
      unsubscribeVotes?.();
      unsubscribeVotes = undefined;

      const uid = user?.uid ?? null;
      const initial = { uid, generation: current, votes: emptyVotes };
      setSession({ ...initial, status: uid ? "loading" : "signed-out" });
      if (!uid) return;

      unsubscribeVotes = onSnapshot(collection(db, "users", uid, "dealVotes"), (snapshot) => {
        if (!active || epoch.generation !== current) return;
        const votes = new Map();
        for (const document of snapshot.docs) {
          const { value } = document.data();
          if (value === 1 || value === -1) votes.set(document.id, value);
        }
        setSession({ ...initial, status: "ready", votes });
      }, (error) => {
        if (active && epoch.generation === current) {
          setSession({ ...initial, status: "error", message: voteMessage(error) });
        }
      });
    }, () => {
      if (!active) return;
      const current = ++epoch.generation;
      unsubscribeVotes?.();
      unsubscribeVotes = undefined;
      setSession({ uid: null, generation: current, status: "error", votes: emptyVotes,
        message: "Couldn't check your sign-in status. Reload the page to try again." });
    });

    return () => {
      active = false;
      epoch.generation++;
      unsubscribeVotes?.();
      unsubscribeAuth();
    };
  }, []);

  async function vote(dealId, direction) {
    if (!dealId || (direction !== 1 && direction !== -1)) return;
    const { uid, generation: current, status } = session;
    // A double click on one listing should leave votes on other listings available.
    const key = JSON.stringify([current, dealId]);
    const sessionIsCurrent = () => lifecycle.current.generation === current;
    const accountIsCurrent = () => sessionIsCurrent() && auth.currentUser?.uid === uid;
    if (!sessionIsCurrent() || inFlight.current.has(key)) return;

    function updateAction(busy, error = "") {
      if (!sessionIsCurrent()) return;
      setActions((previous) => {
        const byDeal = previous.generation === current ? new Map(previous.byDeal) : new Map();
        if (busy || error) byDeal.set(dealId, { busy, error });
        else byDeal.delete(dealId);
        return { generation: current, byDeal };
      });
    }

    if (status === "signed-out") return updateAction(false, "Log in to vote on this deal.");
    if (status !== "ready") return updateAction(false, session.message || "Votes are still loading. Please try again.");
    if (!accountIsCurrent()) return updateAction(false, "Your account changed. Please try again.");

    inFlight.current.add(key);
    updateAction(true);
    try {
      await saveVote(uid, dealId, direction, accountIsCurrent);
      updateAction(false);
    } catch (error) {
      updateAction(false, voteMessage(error));
    } finally {
      inFlight.current.delete(key);
    }
  }

  return {
    loading: session.status === "loading",
    selection: (dealId) => session.votes.get(dealId) ?? 0,
    action: (dealId) => actions.generation === session.generation ? actions.byDeal.get(dealId) : undefined,
    vote,
  };
}
