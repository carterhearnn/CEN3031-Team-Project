import DealList from "../home/DealList.jsx";
import { isApproved } from "../leaderboard/ranking.js";
import { useMySubmissions } from "./useMySubmissions.js";
import "./AccountDealsPage.css";

const statusLabels = new Map([["pending", "Pending"], ["approved", "Approved"], ["denied", "Denied"]]);

// Use the shared deal list and show the review status in its last column.
export default function MySubmissionsPage() {
  const { deals, status, error } = useMySubmissions();

  return <main className="account-deals-page" id="main">
    <div className="site-container">
      {status === "signed-out" ? <>
        <h1>My Submissions</h1>
        <p className="deal-list-status">Log in to view your submissions.</p>
      </> : <DealList heading="My Submissions" sectionId="my-submissions" searchLabel="Search submissions"
        emptyText="You haven’t submitted any deals yet." deals={deals} status={status} error={error}
        showSubmitter={false} actionHeading="Status" renderAction={({ deal }) => {
          // Older listings may have an approval date without a status field.
          const label = statusLabels.get(deal.status) ?? (isApproved(deal) ? "Approved" : "Pending");
          return <span className={`submission-status submission-status-${label.toLowerCase()}`}>{label}</span>;
        }} />}
    </div>
  </main>;
}
