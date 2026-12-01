import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "../firebase.js";
import DealList from "../home/DealList.jsx";
import { useSubmitters } from "../home/useSubmitters.js";
import { isApproved } from "../leaderboard/ranking.js";
import { ADMIN, OWNER } from "../login/roles.js";
import { useAccount } from "../login/useAccount.js";
import "./AccountDealsPage.css";

// A deal waits for review until an admin approves or denies it.
function isPendingDeal(deal) {
  return !isApproved(deal) && deal.status !== "denied";
}

function usePendingDeals(enabled) {
  const [result, setResult] = useState({ deals: [], status: "loading", error: "" });

  useEffect(() => {
    if (!enabled) return undefined;
    return onSnapshot(collection(db, "deals"), (snapshot) => {
      setResult({
        deals: snapshot.docs.map((document) => ({ ...document.data(), id: document.id })).filter(isPendingDeal),
        status: "ready",
        error: "",
      });
    }, () => setResult({ deals: [], status: "error", error: "Couldn't load the deal queue. Refresh to try again." }));
  }, [enabled]);

  return result;
}

function ReviewButtons({ dealId }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function review(status) {
    setBusy(true);
    setError("");
    try {
      // The database rules require an approval time set by the server.
      await updateDoc(doc(db, "deals", dealId), {
        status,
        dateApproved: status === "approved" ? serverTimestamp() : null,
      });
    } catch {
      setError("Couldn't save. Please try again.");
      setBusy(false);
    }
    // On success the deal leaves the queue and this row unmounts.
  }

  return <div className="queue-actions">
    <button className="deal-list-action" type="button" disabled={busy} onClick={() => void review("approved")}>Approve</button>
    <button className="deal-list-action queue-deny" type="button" disabled={busy} onClick={() => void review("denied")}>Deny</button>
    {error && <p className="deal-list-action-error" role="alert">{error}</p>}
  </div>;
}

export default function AdminQueuePage() {
  const account = useAccount();
  const canReview = Boolean(account.user) && !account.loading && !account.error &&
    (account.role === ADMIN || account.role === OWNER);
  const { deals, status, error } = usePendingDeals(canReview);
  const submitters = useSubmitters();

  return <main className="account-deals-page" id="main">
    <div className="site-container">
      {!canReview ? <>
        <h1>Deal Queue (Admin Only)</h1>
        <p className="deal-list-status" role="status">{account.loading ? "Loading account..." : account.error ||
          (account.user ? "Only admins can review deals." : "Log in as an admin to review deals.")}</p>
      </> : <DealList heading="Deal Queue (Admin Only)" sectionId="deal-queue" searchLabel="Search pending deals"
        emptyText="No deals are waiting for approval." deals={deals} status={status} error={error}
        submitters={submitters} actionHeading="Review"
        renderAction={({ deal }) => <ReviewButtons dealId={deal.id} />} />}
    </div>
  </main>;
}
