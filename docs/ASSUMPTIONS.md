# Assumptions

## M1

- Run the Vite frontend and the API on the same origin in production. Vite proxies API requests during local development.
- Keep liveness independent of MongoDB. Use the readiness endpoint to verify MongoDB connectivity.
- Provision collections and indexes with database administration credentials. The application disables Mongoose's automatic collection and index creation.

## M2

- A LINE user can sign in before receiving a membership. The session lists only shops with active records and matching tenant IDs.
- Assign the platform's first super admin with database administration credentials. The API never accepts a platform role during login.
- The web UI opens super-admin pages in the external browser. The API authorizes those actions by database role.
- Record sign-up and LINE profile changes in platform audit logs because those operations have no shop context.

## M3

- Archive tenants, shops, and items with an active flag. Archive a tenant after deactivating its shops. Membership revocation removes the grant and records an audit entry.
- Create one location when a shop is created. Apply imported positive opening quantities to that location on the shop's go-live date.
- Interpret the CSV cost column as Thai baht with up to two decimal places. Import up to 500 rows per file. Existing item names need a different name or an explicit item update.
- Bind the 15-minute CSV preview to the administrator, shop, and file contents.

## M4

- Use one open restock per employee and location. A restock requires both evidence photos and at least one net receipt before submission.
- Store BREAKAGE as a positive magnitude. ADJUST records a signed stock delta and references the original movement. An employee can reverse their own eligible movement within five minutes.
- A confirmed bill freezes its linked receive records for employee undo. An administrator can void the bill first.
- Blind counts can submit a subset of items. A missing item is missing data for reconciliation.
- Accept JPEG, PNG, and WebP evidence up to 5 MiB in a private S3 bucket. The app stores scoped read URLs and verifies object metadata before attaching photos.

## M5

- Submitting a replacement bill increments the calculation version. Voiding keeps its original reconciliation and releases the restock link.
- POS accepts an explicit zero. Missing lines and sales that cannot be attributed to a count interval or location produce pending data.
- Apply full-day POS totals to whole business days bounded by shift counts. Positive sales on a partial boundary day remain unallocated.
