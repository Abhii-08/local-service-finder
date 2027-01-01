# Vercel + Turso deployment

This branch adds a Vercel Node.js function and a persistent Turso/libSQL database. The existing `main` branch is unchanged. The database schema is initialized automatically on the first API request.

## 1. Create the database

1. Create or sign in to a Turso account at https://turso.tech/.
2. Create a database (for example, `local-service-finder`).
3. Copy its database URL. It should use the `libsql://` scheme.
4. Create an authentication token and copy it once.

## 2. Deploy with Vercel

1. Sign in to https://vercel.com/ using GitHub.
2. Select **Add New → Project** and import `Abhii-08/local-service-finder`.
3. Before deploying, set the production branch to `vercel-turso-deployment` (or deploy this branch as a preview first).
4. Keep the project root directory at the repository root. Build command is `npm run build`.
5. Add these environment variables for Production (and Preview if needed):
   - `TURSO_DATABASE_URL`: the database URL from Turso.
   - `TURSO_AUTH_TOKEN`: the database auth token.
   - `LSF_ADMIN_PASSWORD`: a strong password with at least 12 characters.
6. Deploy. Vercel will run the build and serve the frontend and API through `api/index.js`.

## 3. Verify

- Open the deployed homepage.
- Open `/login` and create a customer account.
- Sign in to `/admin` using `LSF_ADMIN_PASSWORD`.
- Submit a test service request and check it in the admin dashboard.
- Refresh the site and confirm that the request and account remain available.

## Notes

- Customer accounts, sign-in history, sessions, service requests, provider applications and listing changes are stored in Turso, not the temporary Vercel filesystem.
- The original `main` branch is not changed. Review this branch and merge it only after deployment tests pass.
- Do not commit database tokens or the admin password. Set them only in Vercel Project Settings → Environment Variables.
- The initial directory contains demo provider profiles and sample reviews, as in the existing application.
