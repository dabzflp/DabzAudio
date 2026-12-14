# DabzAudio Lyric Book

Artist accounts + lyric storage + songwriting (rhyme/rhythm) suggestions.

This is a **separate Railway service** from the Community Hub. It shares the same
PostgreSQL instance but uses `lb_*` tables, so the Community Hub is never touched.

## Architecture

```
Browser (landing-page/lyric-book, on Netlify)
   |  fetch /api/...  (Authorization: Bearer <jwt>  OR  proxied same-origin cookie)
   v
Lyric Book API (this server, on Railway)  --->  PostgreSQL (Railway)
                                          --->  Resend (password-reset emails)
```

- **Auth**: email + password, hashed with bcrypt, session via JWT (httpOnly cookie
  and/or `Authorization: Bearer`).
- **Profiles**: artist questions captured at sign-up (name, genre, influences, etc.).
- **Lyrics**: per-user create / list / read / update / delete.
- **Playback**: owner-only release library for singles and albums, cover art,
  PostgreSQL-backed audio delivery, drag reordering, public share links, and
  mobile background playback with lock-screen media controls where supported.
- **Transfer files**: upload up to 2 GB per transfer, then email recipients or
  copy a link to share directly. Downloadable files expire four days after
  upload completion. Transfer details and per-file download events remain in
  the sender's history until deleted; file bytes are removed at expiration.
  Production stores bytes on a mounted persistent volume configured by
  `TRANSFER_DIR`; active transfer storage is capped at 2 GB by default.
- **AI Assistant**: LangChain-powered lyric suggestions (improve line, rhyme
  analysis, ideas, ask), gated by the same lyric ownership/collaborator check
  as the REST API. Standard membership and the 30-day trial include 120 monthly
  Lyric Book AI credits. Purchased top-up credits never expire. Groq is the
  production provider; Ollama is available for local testing.
- **Vocal Engine**: upload song audio of up to 60 seconds and either convert
  its vocals with ElevenLabs Voice Changer v2 singing mode or clean background
  noise with Voice Isolator. Results are private, downloadable, and cost 3
  Lyric Book AI credits per 10 seconds, rounded up. They are not added to
  Playback or given public share links.
- **Membership**: new accounts receive 30 days of full Lyric Book access with
  no payment method required. Existing accounts are grandfathered. After the
  trial, monthly/annual subscriptions are paid through Stripe (USD/EUR) or
  Paystack (NGN).
- **Suggestions**: rhymes / near-rhymes / syllable counts via the free
  [Datamuse API](https://www.datamuse.com/api/) — a real dictionary, not an AI bot.

## Account security

- Login, signup, password-reset, and MFA verification limits are shared through
  PostgreSQL, so they apply across server instances. They use the Express client
  IP; production trusts one reverse-proxy hop by default. Set `TRUST_PROXY_HOPS`
  to the actual trusted proxy count for your deployment.
- Password resets invalidate existing Lyric Book sessions and unused reset
  links; active collaboration sockets are revalidated every 30 seconds.
  First-seen device/IP combinations trigger an email alert when Resend is
  configured.
- Users can enable optional authenticator-app MFA from **More → Security & MFA**.
  Recovery codes are shown once and stored as hashes. TOTP secrets are encrypted
  with AES-256-GCM; configure `MFA_ENCRYPTION_KEY` as 64 random hex characters, for
  example with `openssl rand -hex 32`. Keep this key private and stable: changing
  it makes existing MFA secrets unreadable.
- Run `npm run migrate` after deploying these security changes.
- Standard membership and the 30-day trial include monthly Lyric Book AI
  credits. Grandfathered accounts (`billing_exempt`) and
  `lb_users.unlimited_access` also receive the monthly allowance. Eligible
  accounts can buy non-expiring top-ups. The legacy subscription `tier` column
  remains for historical billing records; new checkout only creates Standard
  subscriptions.

## Membership pricing

- Standard is £5/month; the annual plan is 11× the monthly amount. Stripe
  currencies are converted from GBP using the latest
  Frankfurter exchange rates, cached for 24 hours, and rounded up to the
  smallest currency unit. Existing subscriptions keep their checkout currency
  and amount. Nigerian Paystack prices remain fixed in NGN.
- If FX rates cannot be reached, GBP and NGN remain available; other Stripe
  currencies are temporarily withheld rather than charged at a stale amount.

## Tables (`server/sql/schema.sql`)

- `lb_users` — email, password_hash
- `lb_profiles` — display_name, artist_name, genre, influences, experience
- `lb_lyrics` — title, body, owner, timestamps
- `lb_reset_tokens` — hashed, single-use, 1-hour password-reset tokens
- `lb_playback_releases` / `lb_playback_tracks` — release metadata, ownership,
  ordering, share tokens, and Cloudinary asset references
- `lb_vocal_generations` — private, account-owned processed vocals and
  processing metadata
- `lb_contracts` / `lb_contract_signers` — saved contracts, signer status,
  signatures, and completion timestamps
- `lb_ai_requests` — minimal audit log (user, lyric, action, provider, time)
  for the AI Assistant; never stores request text or model replies
- `lb_subscriptions` — trial, provider, plan, renewal and access state;
  existing `lb_users` are grandfathered by `billing_exempt`
- `lb_user_mfa`, `lb_mfa_recovery_codes`, and `lb_login_fingerprints` —
  encrypted TOTP setup, one-use recovery codes, and privacy-preserving login
  fingerprints
- `lb_rate_limits` — shared hashed keys and counters for authentication limits

## Run locally

Requires Node.js 20 or newer.

```bash
cd lyric-book/server
npm install
cp .env.example .env   # set DATABASE_URL + JWT_SECRET
npm run migrate        # create tables
npm start              # API + static frontend on http://localhost:4000
```

### Test Creator Access locally

1. Make sure `DATABASE_URL` in `lyric-book/server/.env` points to your **local** PostgreSQL database, then run `npm run migrate` from `lyric-book/server`.
2. Add these settings to `lyric-book/server/.env` (the `.env` beside `package.json`), using the email on your DabzAudio account:

   ```env
   CREATOR_ACCESS_ADMIN_EMAILS="your-account@example.com"
   CREATOR_ACCESS_EMAIL_HASH_KEY="paste-the-output-of-openssl-rand-hex-32-here"
   ```

   Generate the key in a terminal with `openssl rand -hex 32`. Keep it private and stable; it protects both
   email matching and encrypted recipient addresses, so changing it prevents pending invite matching and
   decrypting saved campaign recipients.
   For local testing, `APP_BASE_URL` should be `http://localhost:4000` or unset.
3. Stop and restart `npm start` so the API loads the new settings and Creator Access routes.
4. Sign in at `http://localhost:4000/lyric-book/login.html`. The **Creator Access**
   link appears in the Lyric Book header for an authorized account. You can also
   open `http://localhost:4000/lyric-book/creator-access-admin.html` directly.
5. Test the single-email option with an address you control that has **not** already registered. It sends immediately through Resend and optionally accepts one PDF attachment up to 5 MB. CSV campaigns email up to 10,000 eligible recipients through Resend, optionally attaching the same PDF to each message, and download a CSV copy of links and email status. Send only to people who agreed to receive the invitation. The activity panel records delivery state and signup redemption; Resend delivery/open/click events require the webhook setup described below.

Existing accounts are intentionally skipped. Do not import your full campaign list until this local test works.

## Deploy to Railway

1. Create a **new service** from this repo with root `lyric-book/` (Procfile: `web: node server/start.js`).
2. Set Variables: `DATABASE_URL`, `JWT_SECRET`, `APP_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `CORS_ORIGIN`, `NODE_ENV=production`.
   To manage Creator Access campaigns, also set `CREATOR_ACCESS_ADMIN_EMAILS`
   to the comma-separated email address(es) of authorized DabzAudio accounts
   and    `CREATOR_ACCESS_EMAIL_HASH_KEY` to a stable secret generated with
   `openssl rand -hex 32`. Keep the key private and stable; rotating it
   invalidates pending invitation email matches and prevents decrypting saved campaign recipients.
   Then sign in with an authorized account; its Lyric Book header shows the
   **Creator Access** link. Alternatively, open
   `/lyric-book/creator-access-admin.html` directly to send a single invitation
   through Resend or send a CSV campaign to up to 10,000 eligible recipients. Both
   options can attach one PDF up to 5 MB; a CSV campaign attaches the same PDF
   to each individual message and downloads a CSV copy of invitation links and
   email statuses.
   For Resend activity tracking, configure `RESEND_WEBHOOK_SECRET` with the signing
   secret from a Resend webhook, then point that webhook to
   `https://<your-api-service-domain>/api/resend/webhook`. Subscribe to
   `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`,
   `email.complained`, `email.failed`, `email.suppressed`, `email.opened`, and
   `email.clicked`. Enable open/click tracking for the sender domain in Resend if
   you want those events; they may be incomplete. The endpoint verifies Resend's
   signed raw request and stores only event type, timestamp, and provider IDs.
   CSV links sent through another platform are not tracked by this webhook, though
   their invitation creation, expiry, and redemption still appear in the activity panel.
   For transfers, attach a persistent Railway volume to this service (for
   example mounted at `/data`) and set `TRANSFER_DIR=/data/transfers`. The
   temporary 5 GB volume setup uses a 2 GB maximum per transfer and a 2 GB
   active-storage cap (`TRANSFER_MAX_GB` and `TRANSFER_ACTIVE_GB`); increase
   these only after increasing volume capacity. Without persistent storage,
   uploads can disappear after a restart or redeploy.
   `EMAIL_FROM` must use a sender/domain verified in Resend. If email delivery
   is unavailable, transfers still provide a copyable download link after upload.
   `CORS_ORIGIN` must be a comma-separated list of exact HTTPS frontend origins
   (scheme and host, no paths); production refuses to start without it. Only
   explicitly listed origins are trusted; deploy previews are not automatically allowed.
   Set a private, stable `MFA_ENCRYPTION_KEY` before users enable MFA; changing
   it makes enrolled authenticator secrets unreadable.
3. Run the migration once (Railway shell `npm run migrate`, or `psql $DATABASE_URL -f server/sql/schema.sql`).
4. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`
  for Playback cover art. Audio bytes are stored in PostgreSQL. Each track is
  limited to 100 MB per track and cover art to 5 MB. No per-artist library cap
  is enforced by the app; total storage remains subject to database capacity and
  hosting-plan limits.
5. Point the frontend at the service URL via `landing-page/lyric-book/js/config.js`
   (or add a Netlify `_redirects` proxy for `/api/*`). Playback audio and cover
   uploads use `LB_UPLOAD_API_BASE` to call the Lyric Book service directly.
   Vocal processing and private audio playback use `LB_DIRECT_API_BASE` to
   avoid Netlify's 26-second rewrite-proxy timeout. Production `CORS_ORIGIN`
   must allow the frontend origin for these direct requests.
6. The Lyric Book service is the metered AI gateway for Lyric Book. Set
   `NODE_ENV=production`, `LLM_PROVIDER=groq`, and
   `GROQ_API_KEY` on the Lyric Book service; optionally set `GROQ_MODEL`
   (defaults to `openai/gpt-oss-120b`). Optionally set
   `LYRICBOOK_MONTHLY_AI_CREDITS` (defaults to 120). Verify model availability,
   limits and pricing before launch. An unset `LLM_PROVIDER` defaults to Groq
   in production; unsupported providers and Ollama in production are rejected.
   There is no mock fallback.
7. For local testing without calling Groq, set `LLM_PROVIDER=ollama` and run a local model:
   `brew install ollama && ollama pull llama3.2`. No API key, no rate limit,
   no network dependency — quality is a notch below the hosted providers, but
   it's ideal for iterating on prompts/UI. Optional `OLLAMA_MODEL` /
   `OLLAMA_BASE_URL` override the defaults (`llama3.2` / `http://localhost:11434`).
   An unset `LLM_PROVIDER` defaults to Ollama outside production. AI is
   unavailable if the configured provider or its credentials are unavailable.
8. For memberships, configure Stripe recurring checkout with `STRIPE_SECRET_KEY`
  and a verified `STRIPE_WEBHOOK_SECRET`. For Paystack NGN subscriptions, set
  `PAYSTACK_SECRET_KEY`, create monthly and annual plans in Paystack with
  amounts ₦2,000 and ₦22,000, then set `PAYSTACK_LYRIC_MONTHLY_PLAN_CODE` and
  `PAYSTACK_LYRIC_ANNUAL_PLAN_CODE` in the Lyric Book server environment.
  New accounts get a 30-day app-managed trial without entering a card; checkout
  collects payment only when they subscribe after trial. Existing accounts are
  grandfathered by the migration's `billing_exempt` default.
  Configure Stripe webhooks for Checkout completion, subscription updates, and
  invoice payment failures; the existing `/api/stripe/webhook` endpoint handles
  them. Paystack subscription events use the existing `/api/paystack/webhook`.
9. For natural speech playback and Vocal Engine, set
   `ELEVENLABS_API_KEY` in the Lyric Book server environment (Railway Variables)
   or run the ElevenLabs CLI onboarding from the repository root to store the
   key in the root `.env`. Start the service with `npm start` from
   `lyric-book/server`; its bootstrap loads that root `.env` before importing
   server modules. Optionally set `ELEVENLABS_VOICE_ID` and
   `ELEVENLABS_MODEL_ID` (defaults: George premade voice and `eleven_v4`).
   The API key stays server-side. Text is sent to ElevenLabs only when the user
   presses Listen, and requests are limited per account. If ElevenLabs is
   unavailable, the browser's built-in speech voice remains the fallback.
   Vocal Engine requires access to the Voice Changer and Audio Isolation APIs.
   Singing conversion uses Voice Changer v2 with singing mode; users can select
   from the key's available premade voices. Uploads are limited to 60 seconds
   and 50 MB. Voice conversion and isolation each cost 3 Lyric Book credits
   per rounded-up 10-second unit. [ElevenLabs API pricing](https://elevenlabs.io/pricing/api)
   currently lists both audio processing products at about $0.12 per minute;
   actual plan billing may vary.
   The Voice Isolator is for background-noise removal and is not specifically
   optimized to separate vocals from a full music mix.
  10. Country-based payments: new accounts select their country during signup;
    existing accounts without a country are prompted once before using protected
    Lyric Book features. Nigerian accounts use Paystack/NGN for new subscriptions,
    gifts, invoices, and payout setup. Other countries use Stripe and do not see
    Paystack options. Country is stored as an ISO-3166 alpha-2 code and cannot be
    changed in-app after selection. Existing subscriptions and connected payout
    accounts are not migrated automatically. Stripe Connect onboarding remains
    subject to Stripe's country eligibility.
  11. Gifts have a 0% DabzAudio platform fee. Stripe gifts are direct charges on
    the artist's connected account; Paystack gift processing fees are assigned
    to the artist's Nigerian subaccount. The artist's payout can therefore be
  lower than the displayed gift amount due to processor fees. Invoice fees
  are unchanged. Invoices can optionally CC a manager on invoice and status
  emails; this address is visible to the invoice recipient. Run
  `npm run migrate` after deploying to add the field to existing databases.
  Configure `/api/stripe/webhook` to receive connected-account Checkout events
  as well as platform events so direct-charge gifts update.

## API

| Method | Path | Auth | Body |
| --- | --- | --- | --- |
| POST | /api/auth/signup | - | email, password, displayName, artistName, genre, influences, experience |
| POST | /api/auth/login | - | email, password |
| POST | /api/auth/mfa/verify | - | challengeToken, code |
| GET | /api/auth/mfa/status | yes | - |
| POST | /api/auth/mfa/setup | yes | password |
| POST | /api/auth/mfa/enable | yes | code |
| POST | /api/auth/mfa/disable | yes | password, code |
| POST | /api/lyrics/:id/speech | yes | text, language |
| POST | /api/auth/logout | - | - |
| GET | /api/auth/me | yes | - |
| PUT | /api/profile | yes | displayName, artistName, genre, influences, experience |
| POST | /api/auth/forgot | - | email |
| POST | /api/auth/reset | - | token, password |
| GET | /api/lyrics | yes | - |
| POST | /api/lyrics | yes | title, body |
| GET | /api/lyrics/:id | yes | - |
| PUT | /api/lyrics/:id | yes | title, body |
| DELETE | /api/lyrics/:id | yes | - |
| GET | /api/playback | yes | - |
| GET | /api/vocal-engine/voices | yes | - |
| GET | /api/vocal-engine/generations | yes | - |
| POST | /api/vocal-engine/generations | yes | multipart: audio, processingMode, title?, voiceId?, pitchShiftSemitones? |
| GET | /api/vocal-engine/generations/:id/audio | yes | - |
| DELETE | /api/vocal-engine/generations/:id | yes | - |
| POST | /api/playback/releases | yes | title, description, releaseType |
| PUT | /api/playback/releases/:id | yes | title, description |
| PUT | /api/playback/releases/:id/cover | yes | multipart cover |
| POST | /api/playback/releases/:id/tracks | yes | multipart audio, title |
| PUT | /api/playback/releases/:releaseId/tracks/:trackId/audio | yes | multipart audio |
| PUT | /api/playback/releases/:releaseId/tracks/:trackId | yes | title |
| DELETE | /api/playback/releases/:releaseId/tracks/:trackId | yes | - |
| PUT | /api/playback/releases/:id/tracks/order | yes | trackIds |
| DELETE | /api/playback/releases/:id | yes | - |
| GET | /api/playback/share/:shareToken | - | - |
| POST | /api/playback/tracks/:id/play?token=... | - | - |
| POST | /api/lyrics/:id/assistant | yes | request, action, selectedText |
