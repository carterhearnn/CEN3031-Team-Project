import { useEffect, useRef, useState } from "react";
import { addDoc, collection, serverTimestamp, Timestamp } from "firebase/firestore";
import { auth, db } from "../firebase.js";
import { useAccount } from "../login/useAccount.js";
import { enrichDealRecord } from "../features/deal-discussions/integration.js";
import { buildDealRecord, mergeDealMetadata } from "./dealSubmission.js";
import "./RecordPage.css";

// Every account uses the same form. New deals start as pending and are
// approved or denied from the Admin Deal Queue.
const emptyValues = () => ({ link: "", status: "pending" });

export default function RecordPage() {
  const account = useAccount();
  const [values, setValues] = useState(emptyValues);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState(null);
  // Lock the submission right away, even before the button rerenders.
  const pending = useRef(false);
  const mounted = useRef(true);
  const latestAccount = useRef(account);
  const canSubmit = Boolean(account.user) && !account.loading && !account.error;

  useEffect(() => { latestAccount.current = account; }, [account]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const changeField = (event) => {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    setMessage(null);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setIsSaving(true);
    setMessage(null);

    try {
      // Check that the live sign-in matches the account the form is showing.
      const startingAccount = latestAccount.current;
      if (!startingAccount.user || auth.currentUser?.uid !== startingAccount.user.uid) throw new Error("Log in to submit a deal.");
      if (startingAccount.loading || startingAccount.error) throw new Error("Your account permissions are unavailable. Please try again.");
      const record = buildDealRecord(values, {
        userID: startingAccount.user.uid,
        role: startingAccount.role,
        now: serverTimestamp,
        fromDate: Timestamp.fromDate,
      });
      const current = latestAccount.current;
      if (!mounted.current) return;
      if (auth.currentUser?.uid !== startingAccount.user.uid || current.user?.uid !== startingAccount.user.uid ||
        current.loading || current.error || current.role !== startingAccount.role) {
        throw new Error("Your account or permissions changed. Please submit the deal again.");
      }
      // A retailer can block its preview. The product link is enough to save the deal.
      const enriched = await enrichDealRecord(record);
      await addDoc(collection(db, "deals"), mergeDealMetadata(record, enriched));
      if (mounted.current) {
        setMessage({ kind: "success", text: "Deal submitted for approval." });
        setValues(emptyValues());
      }
    } catch (error) {
      if (mounted.current) setMessage({ kind: "error", text: error.message || "Couldn't add the deal. Please try again." });
    } finally {
      pending.current = false;
      if (mounted.current) setIsSaving(false);
    }
  };

  return <main className="record-page" id="main-content">
    <div className="record-page-heading"><h1>Add a Deal</h1></div>
    <form className="record-form" onSubmit={submit} aria-busy={isSaving}>
      <fieldset disabled={isSaving}>
        <div className="record-field">
          <label htmlFor="record-link">Deal link</label>
          <input id="record-link" name="link" type="url" value={values.link} onChange={changeField}
            autoComplete="url" placeholder="https://" required />
        </div>
        {account.loading ? <p className="record-account-message" role="status">Loading account...</p> : account.error ?
          <p className="record-message record-message-error" role="alert">Couldn't load your account permissions. Please try again.</p> : !account.user &&
          <p className="record-account-message">Log in to submit a deal.</p>}
        <button className="record-submit" type="submit" disabled={isSaving || !canSubmit}>
          {isSaving ? "Saving deal..." : "Add deal"}
        </button>
      </fieldset>
      {message && <p className={`record-message record-message-${message.kind}`} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>}
    </form>
  </main>;
}
