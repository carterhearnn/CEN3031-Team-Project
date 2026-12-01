# Deal details and discussions

Opening a deal takes you to `/deals/<id>`. The detail page shows product
information, the retailer link, a copyable GatorBytes URL, and the discussion.
On desktop the discussion sits beside the product. On mobile it moves below.

## Pages and shared code

- [main.jsx](main.jsx) starts the separate `deal.html` app.
  [routes.js](routes.js) reads the document ID from the URL.
  [data/deals.js](data/deals.js) listens for changes to that Firestore record.
- The main app uses [integration.js](integration.js) to build detail links,
  look up previews, and fill in metadata before saving a submission. Keep this
  interface free of UI and stylesheet imports so the main list can use it on
  its own.
- [DealPage.jsx](DealPage.jsx) and the main app share account controls, the
  wordmark, and the deal vote and deletion controls. The login stylesheet
  keeps its selectors under `.login-*` because both entries load it.
- The detail page has its own layout and reset styles. The isolation check
  checks both the source imports and the built assets. The demo route,
  `/preview/deal`, opens a sample layout with its own discussion key.

## Product preview flow

1. The client sends the retailer link to `/api/deal-preview`. The
   [preview server](../../../server/features/deal-discussions/deal-preview.js)
   checks the destination and each redirect before fetching the page. It also
   caps the response size and keeps redirects and fallbacks within a deadline.
2. Cheerio reads the HTML. The server looks for structured product data,
   social tags, and retailer price fields. The
   [metadata parser](../../../server/features/deal-discussions/product-metadata.js)
   handles currency formats and looks for a price tied to the specific offer.
3. When supported, Amazon and Kohl's public image URLs can fill in a missing
   image. The server verifies the image and rejects placeholder-sized
   responses. A partial preview still helps fill out the listing, and expires
   sooner so a later lookup can pick up more information.
4. The client prefers saved data and fills gaps when it can. If a saved image
   fails, it tries the preview image or shows a placeholder. If the price is
   unavailable, the retailer link becomes **Check price at store**.

Vite and the production Node server both serve the same preview endpoint and
handle direct detail URLs. The main app keeps its own HTML entry.

## Discussion storage

- [Comments.jsx](components/Comments.jsx) uses the signed-in account's UID
  and display name for new posts and replies. Authors can delete their own
  comments. Admins and owners can pin or remove comments in this browser.
- [deals.js](lib/deals.js) builds a thread from comment IDs and parent IDs.
  Replies can be expanded, and pinned comments appear first among siblings.
- [commentPreview.js](lib/commentPreview.js) uses
  `gatorbyte:comment-preview:v1:<dealId>` as the storage key. Keep the key when
  changing the visible brand so existing discussions still load. The loader
  handles older saved likes and guest records. When a parent is deleted,
  replies move to the nearest surviving ancestor or the top level.
- Comment votes and moderation are local to a browser. The buttons on the
  product itself use the shared Firestore deal vote transaction.

## Checks

Run these from `frontend/my-react-app`:

```sh
npm run build
npm run lint
npm run test:server
npm run check:isolation
```

The server suite exercises direct routes on Vite and Node, tests preview
extraction, and checks how failed or unsafe requests are handled. When
reviewing an interaction change, open a direct deal URL and try a reply,
vote, or delete in a test discussion. Check both page entries when changing
a shared component or stylesheet.

## Technical references

- Product names, images, prices, and currencies in structured data. [Google Search Central](https://developers.google.com/search/docs/appearance/structured-data/product-snippet)
- Fallback tags for page titles and images. [Open Graph Protocol](https://ogp.me/)
- Loading and parsing HTML in Node. [Cheerio](https://cheerio.js.org/docs/basics/loading/)
- Building independent HTML entry points. [Vite](https://vite.dev/guide/build.html#multi-page-app)
