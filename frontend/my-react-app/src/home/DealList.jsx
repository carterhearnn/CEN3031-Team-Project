import { useCallback, useId, useMemo, useRef, useState } from "react";
import { dealPath, productLinkTitle, productTitle } from "../features/deal-discussions/integration.js";
import DealVoteControls from "../shared/DealVoteControls.jsx";
import { canVoteOnDeal, dealVoteCount, useDealVotes } from "../shared/dealVotes.js";
import { externalUrl } from "../shared/urls.js";
import { useDealPreview } from "./useDealPreview.js";
import "./DealList.css";

const EMPTY_SUBMITTERS = new Map();

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Keep unknown prices separate from a known price of zero.
function amount(value) {
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function dealDate(deal) {
  for (const value of [deal.dateSubmitted, deal.dateApproved]) {
    const date = value?.toDate?.() ?? (value === undefined || value === null || value === "" ? null : new Date(value));
    if (date instanceof Date && Number.isFinite(date.getTime())) return date;
  }
  return null;
}

function priceLabel(price, currency) {
  if (price === null) return "";
  if (currency) {
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(price); }
    catch { /* An unknown currency must not hide a saved price. */ }
  }
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price);
}

// Start with the saved listing, then use the preview to fill in missing fields.
// A readable link label still gives older deals a title if the preview fails.
function rowModel(deal, previews, submitters) {
  const link = externalUrl(deal.link);
  const metadata = previews.get(link);
  const savedTitle = productTitle(deal.title, link);
  const title = savedTitle || productTitle(metadata?.title, link) || productLinkTitle(link);
  const merchant = text(deal.store) || (link ? new URL(link).hostname.replace(/^www\./, "") : "");
  const savedPrice = amount(deal.price);
  const price = savedPrice ?? amount(metadata?.price);
  const savedImage = externalUrl(deal.imageUrl);
  const userID = typeof deal.userID === "string" ? deal.userID.trim() :
    typeof deal.userID === "number" && Number.isFinite(deal.userID) ? String(deal.userID) : "";
  const submitter = submitters.get(userID) || "Unknown user";
  return {
    deal, link, title, merchant, price, submitter,
    formattedPrice: priceLabel(price, text(savedPrice === null ? metadata?.currency : deal.currency)),
    images: [savedImage, externalUrl(metadata?.image)].filter(Boolean),
    date: dealDate(deal),
    // On the wishlist, "Newest" means most recently saved.
    sortDate: dealDate({ dateSubmitted: deal.dateSaved }) || dealDate(deal),
    upvotes: dealVoteCount(deal.upvotes),
    hasPreview: previews.has(link),
    needsPreview: !savedTitle || !savedImage || savedPrice === null,
    searchText: [title, deal.link, merchant, submitter, deal.category, deal.description, metadata?.description].filter(Boolean).join(" ").toLowerCase(),
  };
}

function sortRows(rows, sort) {
  // Break date ties by ID so rows with the same timestamp stay in a stable order.
  const newest = (a, b) => (b.sortDate?.getTime() || 0) - (a.sortDate?.getTime() || 0) || String(a.deal.id).localeCompare(String(b.deal.id));
  return [...rows].sort((a, b) => {
    if (sort === "upvotes") return b.upvotes - a.upvotes || newest(a, b);
    if (sort === "price-asc" || sort === "price-desc") {
      // Leave unknown prices at the bottom in either direction.
      if (a.price === null && b.price !== null) return 1;
      if (b.price === null && a.price !== null) return -1;
      if (a.price !== null && b.price !== null && a.price !== b.price) return sort === "price-asc" ? a.price - b.price : b.price - a.price;
    }
    return newest(a, b);
  });
}

function DealRow({ model, onPreview, renderAction, showSubmitter, voting }) {
  const element = useRef(null);
  const [brokenImages, setBrokenImages] = useState([]);
  const image = model.images.find((url) => !brokenImages.includes(url));
  // A broken saved image can trigger a lookup even if the other fields are complete.
  useDealPreview(model.link, !model.hasPreview && (model.needsPreview || !image), element, onPreview);
  return <li>
    <div className="deal-list-row">
      <a ref={element} className="deal-list-main" href={model.deal.id ? dealPath(model.deal.id) : model.link || undefined}
        rel={!model.deal.id && model.link ? "noreferrer" : undefined}>
        <div className="deal-list-thumbnail">
          {image ? <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBrokenImages((current) => [...current, image])} /> :
            <svg width="30" height="30" viewBox="0 0 40 40" fill="none" aria-hidden="true"><rect x="7" y="10" width="26" height="26" rx="4" stroke="currentColor" strokeWidth="1.5" /><path d="M14 14V9a6 6 0 0 1 12 0v5M15 24h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>}
        </div>
        <div className="deal-list-copy">
          <h2 className="deal-list-title">{model.title}</h2>
          <p className="deal-list-meta">
            {model.merchant && <span>{model.merchant}</span>}
            {model.merchant && model.date && <span aria-hidden="true">·</span>}
            {model.date && <time dateTime={model.date.toISOString()}>{model.date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</time>}
            {showSubmitter && <>
              {(model.merchant || model.date) && <span aria-hidden="true">·</span>}
              <span>Submitted by <span className="deal-list-submitter">{model.submitter}</span></span>
            </>}
          </p>
        </div>
      </a>
      <div className="deal-list-price">
        <span className="deal-list-sr-only">Price: </span>
        {model.formattedPrice ? <strong>{model.formattedPrice}</strong> : model.link ?
          <a className="deal-list-store-price" href={model.link} rel="noreferrer" aria-label={`Check price for ${model.title} at the store`}>Check price</a> :
          <span className="deal-list-unavailable" aria-label="Price unavailable">—</span>}
      </div>
      <div className="deal-list-votes">
        {canVoteOnDeal(model.deal) && <DealVoteControls deal={model.deal} voting={voting} />}
      </div>
      {renderAction && <div className="deal-list-actions">{renderAction(model)}</div>}
    </div>
  </li>;
}

// Pages share the rows and filters. Each caller provides the action or status
// that belongs in its last column.
export default function DealList({ deals = [], status = "ready", error = "", submitters = EMPTY_SUBMITTERS,
  heading = "All deals", sectionId = "deals", searchLabel = "Search deals", emptyText = "No deals yet.",
  showSubmitter = true, actionHeading = "", renderAction }) {
  const headingId = useId();
  const searchId = useId();
  const sortId = useId();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [previews, setPreviews] = useState(() => new Map());
  const voting = useDealVotes();
  const onPreview = useCallback((link, data) => {
    // Remember failed lookups too so they don't start again on the next render.
    setPreviews((current) => current.has(link) ? current : new Map(current).set(link, data));
  }, []);
  const search = query.trim().toLowerCase();
  // Rebuild the searchable text when a preview adds a title or description.
  const rows = useMemo(() => sortRows(deals.map((deal) => rowModel(deal, previews, submitters))
    .filter((row) => row.searchText.includes(search)), sort), [deals, previews, search, sort, submitters]);

  return <section className="deal-list-section" id={sectionId} aria-labelledby={headingId}>
    <div className="deal-list-heading">
      <h1 id={headingId}>{heading}</h1>
      <label className="deal-list-search" htmlFor={searchId}>
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="1.5" /><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        <span className="deal-list-sr-only">{searchLabel}</span>
        <input id={searchId} type="search" placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
    </div>
    <div className="deal-list-toolbar">
      <p className="deal-list-count" role="status">{status === "ready" ? `${rows.length} ${rows.length === 1 ? "deal" : "deals"}${search ? " found" : ""}` : ""}</p>
      <div className="deal-list-sort"><label htmlFor={sortId}>Sort by</label><select id={sortId} value={sort} onChange={(event) => setSort(event.target.value)}>
        <option value="newest">Newest</option><option value="upvotes">Most upvoted</option>
        <option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option>
      </select></div>
    </div>
    {status === "loading" ? <p className="deal-list-status" role="status">Loading deals...</p> : status === "error" ?
      <p className="deal-list-status" role="alert">{error || "Couldn't load deals. Refresh to try again."}</p> : rows.length === 0 ?
        <p className="deal-list-status">{search ? "No matching deals." : emptyText}</p> :
        <div className={`deal-list-panel${renderAction ? " deal-list-has-actions" : ""}`}>
          <div className="deal-list-column-head" aria-hidden="true"><span>Deal</span><span>Price</span><span>Votes</span>{renderAction && <span>{actionHeading}</span>}</div>
          <ul className="deal-list-rows">{rows.map((model) => <DealRow key={model.deal.wishlistID || model.deal.id} model={model}
            onPreview={onPreview} renderAction={renderAction} showSubmitter={showSubmitter} voting={voting} />)}</ul>
        </div>}
  </section>;
}
