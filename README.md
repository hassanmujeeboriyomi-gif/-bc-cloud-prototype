# BC_Cloud

BRAND CALIPHATE’s agency website and BC_Cloud client workspace. The original website builder is available at `/demo/` with the same browser-local draft and profile keys.

## Publishing portfolio work

Add only approved projects to `src/portfolio.ts`. Put cleared images for those projects in `public/portfolio/`. Each entry takes a title, category, summary, designer credit, cover image with alternative text, and any additional project images. Use the image credit field where required. Keep drafts and private source material outside `public/`, since every file in that directory is included in the published site. The public work section shows an empty state until entries are added.

## Development and release checks

Install dependencies with `npm ci`. Run `npm run check` for TypeScript checks and `netlify dev --port 8889` to exercise the agency site, demo, and local function routing. Hosted Identity email, account sessions, and the managed database require a real Netlify preview or deploy for end-to-end verification. The application expects a Netlify Database with the checked-in migration applied automatically by Netlify.

Clients register at `/portal/` and confirm their email. A verified Identity account acquires a workspace profile on its first portal visit. Assign `bc_admin` as an application role in Netlify Identity only to verified staff accounts. Use separate client and staff test accounts to check that a client cannot read another client’s projects, deliveries, or invoices. Files are stored privately in Netlify Blobs. Each upload is limited to 4 MB for the Functions request and response size limits.

Paystack uses `PAYSTACK_SECRET_KEY` in the Functions runtime. Preview accepts a test key. Production accepts a live key. The hosted checkout callback returns to `/portal/`. The Paystack webhook endpoint is `/api/paystack/webhook`, and Paystack must be able to reach it without Netlify team login. Verify a test checkout, settled invoice, and repeated webhook delivery before enabling live payments. The workspace displays when checkout is unavailable in its deploy environment.
