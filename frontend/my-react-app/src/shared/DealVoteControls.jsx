import { canVoteOnDeal, dealVoteCount } from "./dealVotes.js";

// Abbreviate large scores so they still fit in a deal row.
const scoreFormat = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export default function DealVoteControls({ deal, voting }) {
  const { id } = deal;
  const upvotes = dealVoteCount(deal.upvotes);
  const downvotes = dealVoteCount(deal.downvotes);
  const score = upvotes - downvotes;
  const selection = voting.selection(id);
  const action = voting.action(id);
  const disabled = !id || !canVoteOnDeal(deal) || Boolean(action?.busy) || voting.loading;
  const voteButton = (direction, label, count) => (
    <button className="deal-vote-button" data-direction={direction} type="button" disabled={disabled}
      title={label} aria-label={`${label} this deal (${count} ${label.toLowerCase()}${count === 1 ? "" : "s"})`}
      aria-pressed={selection === direction} onClick={() => void voting.vote(id, direction)}>
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3 3.5 10H7v6h6v-6h3.5L10 3Z" />
      </svg>
    </button>
  );

  return <div className="deal-vote-controls">
    <div className="deal-vote-buttons" data-selection={selection} role="group" aria-label="Deal votes" aria-busy={Boolean(action?.busy)}>
      {voteButton(1, "Upvote", upvotes)}
      <output className="deal-vote-count" title={`${upvotes} up · ${downvotes} down`} aria-label={`Vote score ${score}`}>
        {scoreFormat.format(score)}
      </output>
      {voteButton(-1, "Downvote", downvotes)}
    </div>
    {action?.error && <p className="deal-vote-message" role="alert">{action.error}</p>}
  </div>;
}
