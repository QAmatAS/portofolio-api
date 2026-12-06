# Portfolio — API

Express + TypeScript API for my portfolio's contact form, deployed as a serverless Express app on
Vercel. Contact messages are delivered to my inbox through [Resend](https://resend.com).

## Endpoints

- `GET /api/health` → `{ ok, uptime, emailConfigured }`
- `POST /api/contact` → accepts `{ name, email, message }`

Includes validation, a hidden honeypot field, and rate limiting (5 messages per 10 minutes per IP).
On Vercel the limiter is per function instance, so it is best-effort — add Vercel Firewall or a
shared store if you need strict global limits.

## Local development

```bash
npm install
cp .env.example .env   # fill in RESEND_API_KEY + CONTACT_TO, or leave blank
npm run dev
```

API: http://localhost:4000

Without Resend credentials, local submissions are appended to `data/messages.jsonl` so you can test
the frontend without an email account.

## Deploy to Vercel

1. Import this repository at [vercel.com/new](https://vercel.com/new).
2. Vercel auto-detects **Express** and uses `src/app.ts` as the entry point. A small `vercel.json`
   ensures dev dependencies (TypeScript and type packages) are installed during the build.
3. Add environment variables under **Settings → Environment Variables**:
   - `RESEND_API_KEY` — from https://resend.com/api-keys
   - `CONTACT_TO` — your inbox address
   - `CONTACT_FROM` — e.g. `Portfolio <hello@yourdomain.com>` (must be verified in Resend)
   - `CORS_ORIGIN` — optional, e.g. `https://yourdomain.com` (leave empty to allow any origin)
4. Deploy, then copy the deployment URL into the frontend's `VITE_API_URL`.

### Resend notes

- Verify your domain in Resend to send from it. For a quick test you can use
  `Portfolio <onboarding@resend.dev>`, but it only delivers to the email on your Resend account.
- Replies go straight to the visitor because the submitter's address is set as `replyTo`.

## Scripts

| Script             | What it does                            |
| ------------------ | --------------------------------------- |
| `npm run dev`      | Local Express server with reload        |
| `npm run build`    | Compile TypeScript to `dist/`           |
| `npm run start`    | Run the compiled local server           |
| `npm run typecheck`| Type-check without emitting             |
