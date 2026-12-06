# MongoDB runtime permissions

Provision the schema with a database administration account using `npm run db:provision`. Give the web application a separate Atlas database user with a custom role scoped to the Stockwatch database. In Atlas, create the role under Database Access, add the privileges below, and assign only that role to the runtime user. Put the runtime user's connection string in `MONGODB_URI`.

| Collections                                                                                                                                                                             | Actions                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `stock_movements`, `stock_counts`, `stock_count_lines`, `audit_logs`, `platform_audit_logs`, `employee_requests`, `purchase_bill_lines`, `bill_reconciliations`, `pos_daily_sale_lines` | `find`, `insert`                     |
| `tenants`, `shops`, `users`, `items`, `restock_sessions`, `purchase_bills`, `pos_daily_sales`                                                                                           | `find`, `insert`, `update`           |
| `memberships`                                                                                                                                                                           | `find`, `insert`, `update`, `remove` |
| `locations`                                                                                                                                                                             | `find`, `insert`                     |

The application consumes pre-created collections and indexes. The runtime role needs separate privileges for notification delivery, cron runs, and rate counters when those modules are enabled. Keep collection and index administration in the provisioning account, and keep its URI outside the deployed application.

The append-only repository supplies reads and inserts. The database role reinforces that contract. A stock correction appends an ADJUST referencing the original movement. A bill or POS correction voids the old header and preserves the original lines.

On a disposable staging database, sign in and record a stock count or movement using the runtime user. Verify that the app writes the ledger and audit entries, then use the same credentials to verify that MongoDB rejects an update or removal on the append-only collections.
