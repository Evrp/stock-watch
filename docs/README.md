# Development setup

## Requirements

- Node.js 24 and npm.
- A MongoDB replica set. Use an Atlas connection string or a local replica set.

## Run locally

```sh
npm ci
cp .env.example .env
docker compose up -d mongodb
# In a second terminal:
npm run storage:emulator
# In the first terminal:
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` to the local NestJS server. The API's liveness endpoint is `GET /api/health`. Its database readiness endpoint is `GET /api/health/ready`.

Compose runs MongoDB 8 as a single-node replica set, which supports the transactions used by the API. The local URI in `.env.example` connects to it at `127.0.0.1:27017`. Photos use the Firebase Storage Emulator, matching the provider in `manager-cost`, and emulator data persists under the ignored `.firebase-data/` directory. For hosted environments, set `FIREBASE_STORAGE_BUCKET` and `FIREBASE_SERVICE_ACCOUNT` to the production bucket and service account JSON. Keep service-account keys out of Git. Stop MongoDB with `docker compose down`; its data stays in the `stockwatch-mongodb-data` volume. To delete local database data, use `docker compose down -v`.

| Variable      | Purpose                              |
| ------------- | ------------------------------------ |
| `MONGODB_URI` | Required database connection string. |
| `PORT`        | Local API port. Defaults to `3000`.  |

## Verify changes

```sh
npm run format:check
npm run lint
npm run build
npm test
```

The build compiles the shared package and NestJS before bundling the Vite app. CI runs the same checks on pushes and pull requests.

## Configure Vercel

Set the project root to the repository root. Set `MONGODB_URI` and `NODEJS_HELPERS=0` in the Vercel environment. The helper setting leaves the incoming request stream and query parsing to Express. The root `vercel.json` configures the Vite output and forwards API calls to one Node.js function. The production handler initializes NestJS once per instance and opens a shared MongoDB connection on demand.

## Configure LINE Login and tenancy

Create a LIFF app with the `openid` and `profile` scopes. Set its endpoint URL to the deployed web origin.

| Variable                 | Purpose                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `LINE_LOGIN_CHANNEL_ID`  | ID of the LINE Login channel that owns the LIFF app.                                    |
| `VITE_LIFF_ID`           | Public LIFF app ID embedded in the Vite bundle.                                         |
| `JWT_SECRET`             | Server-only secret of at least 32 characters. Generate one with `openssl rand -hex 32`. |
| `APP_ORIGIN`             | Exact frontend origin for browser mutations. Required in production.                    |
| `MONGODB_ADMIN_URI`      | Optional database administration URI used only by the provisioning command.             |
| `DEV_LOGIN_ENABLED`      | Enables fake username sign-in for local development or Vercel Preview only.             |
| `VITE_DEV_LOGIN_ENABLED` | Shows the fake username sign-in form in the web build.                                  |

Set both development login variables to `true` only for local development or the Vercel Preview environment. The API rejects fake login whenever `VERCEL_ENV=production` or production is detected outside Preview. Fake accounts use separate `DEV_<username>` identities and have no shop memberships by default.

Run `npm run build`, then `npm run db:provision` before signing in for the first time. This creates the collections and indexes. Use an administration URI for provisioning in production.

The API verifies the ID token with LINE and issues a 30-minute HTTP-only session cookie. Membership changes take effect on the next API request. The integration tests start a temporary MongoDB replica set. The first run downloads its server binary.

## Create a tenant and import items

Sign in once with the intended super-admin LINE account. Use an administrator database connection to grant system access to that user. In `mongosh`, run `db.users.updateOne({ line_user_id: "<verified LINE user ID>" }, { $set: { role: "super_admin" } })`. Open the app in a web browser after the grant.

Create a tenant and a shop in the super-admin workspace. Set the go-live date and local cutoff before importing. Assign users after they sign in once.

Upload or paste a CSV in the item import page. Review the preview before committing. The cost column accepts baht. Quantities count bottles.

```csv
name,pack_size,cost,min_level,opening_qty
Soda,24,12.50,12,48
```

Shop administrators can approve employee proposals or deactivate items. The employee catalog omits item costs.

## Configure private photo uploads

Set `AWS_REGION`, `S3_BUCKET`, and the AWS credentials or workload identity. Set `S3_ENDPOINT` for a compatible provider that supports conditional PUT. Keep public access blocked. Grant the app `s3:PutObject` and `s3:GetObject` only on the `stockwatch/` prefix.

Allow browser CORS PUT requests to the bucket from the frontend origin with `Content-Type` and `If-None-Match` headers. Uploads use a five-minute signed URL bound to the object name, content type, and file size. Conditional PUT prevents later uploads from replacing that object. The database stores a scoped read URL and the API signs a short-lived download after checking membership.

## Record stock

The employee workspace has pages for restock, blind counts, breakage, pending bills, and personal history. Pick a location and record the bottles you count. A restock records a before count, two photos, received quantities, and an after count or a skip reason.

Check the receipt after a save. The browser retries queued employee commands with their original request IDs. Use history to undo your own eligible movement within five minutes. The API records a compensating movement with the reason. Shop administrators can record a correction through the adjustment endpoint.

## Reconcile purchases and POS

Create a draft bill, link a submitted restock when available, and confirm the bill to compare invoiced and received bottles. Void the record with a reason before entering a replacement. Enter and confirm a POS summary per business day. Record zero explicitly for items with no sales.

Use the variance page to compare restock counts or consecutive counts at one location. Missing counts, unconfirmed bills, missing POS summaries, and unallocated sales can leave results pending. `BACKDATE_DAYS` controls the backdated flag and defaults to three days.

## Connect LINE Official Account

Create employee and administrator rich menus in the Messaging API channel. Set `LINE_EMPLOYEE_RICH_MENU_ID` and `LINE_ADMIN_RICH_MENU_ID` to their IDs. Set `LINE_MESSAGING_TOKEN` to the channel access token, `LINE_MESSAGING_SECRET` to the channel secret, and `LINE_LIFF_URL` to the public `https://liff.line.me/<LIFF_ID>` URL. Use the same LINE provider for the Messaging API and Login channels so their user IDs match.

Configure the OA webhook at `/api/line/webhook` on the deployed origin and enable webhook redelivery. Users need to add the OA before it can send them push notifications. Stockwatch syncs role menus after sign-in, membership changes, and relevant LINE events. Accounts with administrator access to any active shop get the administrator menu.

Set `CRON_SECRET` in the Vercel environment. The five-minute outbox retry requires a Vercel plan that supports that interval. The bill page contains all reconciliation lines. The Flex summary shows the first fifteen lines and links to the bill.

Generate the two menu definitions after building the API. Export `LINE_LIFF_URL` in the shell first.

```sh
npm run build -w @stockwatch/api
node apps/api/dist/line/print-rich-menus.js employee > employee-menu.json
node apps/api/dist/line/print-rich-menus.js shop_admin > admin-menu.json
```

Create each rich menu using the corresponding JSON and upload its matching JPG from `apps/api/assets/line-menus/`. Each button opens the requested page for a shop with the applicable role. Users with more than one eligible shop see a shop picker. [LINE rich menu API](https://developers.line.biz/en/reference/messaging-api/#create-rich-menu)
