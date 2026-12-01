import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../../../firebase.js";

// Return the listener cleanup so the page can stop watching when its listing changes.
export function watchDeal(dealId, onDeal, onError) {
  return onSnapshot(doc(db, "deals", dealId), (snapshot) => {
    onDeal(snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null);
  }, onError);
}
