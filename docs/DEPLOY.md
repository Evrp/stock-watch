# Vercel deployment checklist

- Select Node.js 24. Set the Vercel project root to the repository root.
- Run `npm ci`, `npm run lint`, `npm run build`, and `npm test` locally.
- Provision the Atlas database using the administrator URI. Configure a separate runtime role using [DB_SECURITY.md](DB_SECURITY.md).
- Set the deployment environment variables listed in [README.md](README.md). Set `APP_ORIGIN` to the exact public origin and `NODEJS_HELPERS=0` for the Node API handler.
- Set the LIFF endpoint per environment and enable the `openid` and `profile` scopes.
- Set the S3 browser CORS rule and restrict the object's IAM policy to the Stockwatch prefix.
- After deploying, verify both `/api/health` and `/api/health/ready`. Test LIFF login, stock entry, bill confirmation, and a second tenant's access. Use a private test shop and test channel for the deployment smoke test.

On Vercel Hobby, each cron can run once per day. The outbox retry runs daily at 05:15 UTC. Use a plan that supports minute-level cron scheduling if notification retries need to run every few minutes.

The Vercel install command uses `npm install --include=dev` because the committed npm lockfile currently omits optional Linux packages required by npm's strict `ci` check. Regenerate and validate the lockfile on Linux before switching this command back to `npm ci`.
