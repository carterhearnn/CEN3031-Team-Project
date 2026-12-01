# GatorBytes

GatorBytes collects community-submitted deals in a searchable feed. The React
app uses Firebase Authentication and Firestore. A Node service uses Cheerio to
read product previews from retailer pages.

## Run locally

From `frontend/my-react-app`:

```sh
npm install
npm run dev
```

Open the URL Vite prints. Restart the dev server after changing Vite config or
server middleware so it loads the new code.

## Pages

| Path | What you can do |
| --- | --- |
| `/` or `/deals` | Browse approved deals, search listing details, or sort by date, upvotes, or price. |
| `/deals/<id>` | Open a specific deal, follow the retailer link, copy the GatorBytes URL, or join the discussion. |
| `/submit` | Sign in and submit a retailer URL for review. |
| `/my-submissions` | Click your name in the header to see live Pending, Approved, or Denied statuses for deals tied to your account. |
| `/wishlist` | See your saved deals, filter them, and remove entries. |
| `/leaderboard` | Switch between Top Users and Top Deals, or refresh the rankings. |
| `/deal-queue` | Review pending deals as an admin or owner. Approved and denied deals leave the queue. |
| `/preview/deal` | Open a sample deal layout with a discussion saved in your browser. |

## How a deal reaches the feed

1. The same URL form serves all accounts. It checks the sign-in and creates a
   pending record with the account UID, Firestore's submission timestamp, and
   zero upvotes. The form also tries to save product metadata when available.
2. An admin or owner reviews pending deals in **Deal Queue**. Approve writes the
   status and a Firestore server timestamp. Deny sets the status to denied and
   clears the approval time.
3. The public feed listens for deal changes and filters for approval.
   Deal rows look up submitter names using profile IDs, including older numeric
   IDs. **My Submissions** listens for deals whose `userID` matches the
   current Firebase UID.

Admins and owners can delete listings from the feed or deal detail page after
confirming. The checked-in rules allow public reads of deal documents, so the
feed's approval filter determines what appears in the feed. A direct detail
link reads the document by its ID.

## Accounts, wishlist, and voting

- **Accounts.** Users can sign in with Google or use email and password. A
  first sign-in creates a Firestore profile at `users/<uid>`. Returning users
  keep their existing profile and role. The numeric `userState` field is
  `0` for Member, `1` for Admin, and `2` for Owner. The app and rules use
  the older `userStatus` field when `userState` is absent.
- **Wishlist.** The page listens for records with the current account's UID.
  Each new save uses a document ID based on the user and deal IDs, so saving
  twice targets the same record. The page joins those records with live deal
  information. Saved names and links give older entries a fallback.
- **Deal voting.** An approved listing can receive one upvote or downvote per
  signed-in account. Clicking your current vote clears it. Clicking the other
  vote switches sides. A transaction updates `users/<uid>/dealVotes/<dealId>`
  and the deal's totals together. The score is upvotes minus downvotes. The
  **Most upvoted** sort and leaderboard use the upvote count.
- **Discussions.** Sign in to post or reply. The UI supports threaded replies,
  comment votes, deletion, and role-based pinning. A discussion and its votes
  live in this browser's storage for that deal. See the
  [deal discussion guide](src/features/deal-discussions/README.md) for how
  that storage works.

## Where the code lives

| Area | Start here |
| --- | --- |
| Main routes and shared navigation | [App.jsx](src/App.jsx) |
| Approved deal listener, list rendering, and preview queue | [useDeals.js](src/home/useDeals.js), [DealList.jsx](src/home/DealList.jsx), [useDealPreview.js](src/home/useDealPreview.js) |
| URL submission and optional metadata | [RecordPage.jsx](src/pages/RecordPage.jsx), [dealSubmission.js](src/pages/dealSubmission.js) |
| Pending review and listing deletion | [AdminQueuePage.jsx](src/pages/AdminQueuePage.jsx), [DealDeleteButton.jsx](src/shared/DealDeleteButton.jsx) |
| Auth and role lookup | [login.jsx](src/login/login.jsx), [useAccount.js](src/login/useAccount.js), [profile.js](src/login/profile.js) |
| Current account views | [useMySubmissions.js](src/pages/useMySubmissions.js), [useWishlist.js](src/wishlist/useWishlist.js), [records.js](src/wishlist/records.js) |
| Deal vote controls and transaction | [DealVoteControls.jsx](src/shared/DealVoteControls.jsx), [dealVotes.js](src/shared/dealVotes.js), [firestore.rules](firestore.rules) |
| Rankings | [Leaderboard.jsx](src/leaderboard/Leaderboard.jsx), [ranking.js](src/leaderboard/ranking.js) |
| Deal detail, discussions, and metadata service | [DealPage.jsx](src/features/deal-discussions/DealPage.jsx), [Comments.jsx](src/features/deal-discussions/components/Comments.jsx), [deal-preview.js](server/features/deal-discussions/deal-preview.js) |

The original carousel remains in `src/home/DealCarousel.jsx`. The deal feed
now uses the reusable list.

## Preview service and hosting

Submitting a URL calls the same-origin `/api/deal-preview?url=...` endpoint.
It accepts public HTTP(S) URLs and checks the addresses, redirects, time, and
response size. The parser looks for a product title, image, description, price,
and currency. Supported Amazon and Kohl's listings can fall back to a verified
retailer image. The list also fetches missing metadata when a row approaches the
viewport. If the preview fails or the price is missing, users can still save the
deal and check the price at the retailer.

Vite serves the API during development and preview. For production, run
`npm run build` followed by `npm start` to serve the built pages and API with
Node. Set `PORT` and `HOST` for the deployment as needed. Custom hosts need to
serve `deal.html` for `/deals/<id>` and `/preview/deal`, serve `index.html`
for the other page routes, and forward the preview endpoint to the Node service.

## Verify a change

From `frontend/my-react-app`:

```sh
npm run lint
npm run build
npm run test:server
npm run check:isolation
```

The server tests cover metadata parsing, URL validation, and direct page
routing. The isolation check uses the build manifest to verify that the detail
page can load with its own styles. GitHub Actions runs these checks on pull
requests that change this app.

The rules tests use a local Firestore emulator and a demo project. Install Java
21 or newer, then run these PowerShell commands from `frontend/my-react-app`:

```powershell
$rulesTools = Join-Path $env:TEMP 'gatorbyte-rules-tools'
npm install --prefix $rulesTools --package-lock=false --no-audit --no-fund firebase-tools @firebase/rules-unit-testing firebase
$env:RULES_TEST_DEPENDENCIES = $rulesTools
& (Join-Path $rulesTools 'node_modules/.bin/firebase.cmd') emulators:exec --only firestore --project demo-gatorbyte --config firebase.json 'node scripts/test-firestore-rules.mjs'
Remove-Item Env:RULES_TEST_DEPENDENCIES
```

The checked-in rules must be published to the intended Firebase project to
apply these permissions there. A project maintainer can deploy them with the
authenticated Firebase CLI:

```sh
firebase deploy --only firestore:rules --project <your-project-id>
```

## Technical references

- Sign-in and the current account's UID. [Firebase Authentication](https://firebase.google.com/docs/auth/web/start)
- Listening for new snapshots from a filtered query. [Firestore realtime updates](https://firebase.google.com/docs/firestore/query-data/listen)
- Saving related updates together and validating the resulting state. [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions) · [Security Rules](https://firebase.google.com/docs/firestore/security/rules-conditions)

## Development history

- **Ethan** added the early prototype, live browsing, deal discussions, and
  preview service. Later work added the list layout, wishlist, account and
  role handling, Firestore rules and tests, My Submissions, deal votes,
  metadata improvements, and branding. [PR #1](https://github.com/carterhearnn/CEN3031-Team-Project/pull/1) · [PR #5](https://github.com/carterhearnn/CEN3031-Team-Project/pull/5) · [PR #7](https://github.com/carterhearnn/CEN3031-Team-Project/pull/7) · [PR #9](https://github.com/carterhearnn/CEN3031-Team-Project/pull/9)
- **Lawrence** set up the active React/Vite and Firestore app, added Google
  and email/password sign-in, and built the earlier approval form.
  [PR #2](https://github.com/carterhearnn/CEN3031-Team-Project/pull/2) · [PR #6](https://github.com/carterhearnn/CEN3031-Team-Project/pull/6) · [PR #8](https://github.com/carterhearnn/CEN3031-Team-Project/pull/8) · [PR #10](https://github.com/carterhearnn/CEN3031-Team-Project/pull/10)
- **Carter** wrote the ranking logic, added commenter account names, and moved
  review to the dedicated Deal Queue. Ethan integrated the rankings with the
  page layout and deal links. [PR #4](https://github.com/carterhearnn/CEN3031-Team-Project/pull/4) · [PR #11](https://github.com/carterhearnn/CEN3031-Team-Project/pull/11) · [PR #12](https://github.com/carterhearnn/CEN3031-Team-Project/pull/12)
