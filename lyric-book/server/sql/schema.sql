-- DabzAudio Lyric Book schema (PostgreSQL)
-- Run with: npm run migrate   (or psql <DATABASE_URL> -f sql/schema.sql)
-- Tables are namespaced with the lb_ prefix so they never collide with the
-- Community Hub tables when sharing the same Postgres instance.

CREATE TABLE IF NOT EXISTS lb_users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Existing accounts are grandfathered; signup explicitly sets this false.
ALTER TABLE lb_users ADD COLUMN IF NOT EXISTS billing_exempt BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE lb_users ADD COLUMN IF NOT EXISTS country_code TEXT;
ALTER TABLE lb_users ADD COLUMN IF NOT EXISTS auth_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lb_users ADD COLUMN IF NOT EXISTS unlimited_access BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS lb_rate_limits (
  bucket_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  hit_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lb_rate_limits_window ON lb_rate_limits(window_started_at);

CREATE TABLE IF NOT EXISTS lb_user_mfa (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  secret_ciphertext BYTEA NOT NULL,
  secret_iv BYTEA NOT NULL,
  secret_tag BYTEA NOT NULL,
  enabled_at TIMESTAMPTZ,
  last_totp_step BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE lb_user_mfa ADD COLUMN IF NOT EXISTS last_totp_step BIGINT;

CREATE TABLE IF NOT EXISTS lb_mfa_recovery_codes (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, code_hash)
);
CREATE INDEX IF NOT EXISTS idx_lb_mfa_recovery_codes_user ON lb_mfa_recovery_codes(user_id) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS lb_login_fingerprints (
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  fingerprint_hash TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, fingerprint_hash)
);
CREATE INDEX IF NOT EXISTS idx_lb_login_fingerprints_seen ON lb_login_fingerprints(user_id, last_seen_at);

CREATE TABLE IF NOT EXISTS lb_subscriptions (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'trialing',
  plan TEXT,
  currency TEXT,
  provider TEXT,
  trial_started_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  stripe_checkout_session_id TEXT,
  paystack_customer_code TEXT,
  paystack_reference TEXT,
  paystack_subscription_code TEXT,
  paystack_email_token TEXT,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lb_subscription_status CHECK (status IN ('trialing', 'pending', 'active', 'past_due', 'canceled', 'incomplete')),
  CONSTRAINT lb_subscription_plan CHECK (plan IS NULL OR plan IN ('monthly', 'annual')),
  CONSTRAINT lb_subscription_provider CHECK (provider IS NULL OR provider IN ('stripe', 'paystack'))
);
ALTER TABLE lb_subscriptions ADD COLUMN IF NOT EXISTS paystack_customer_code TEXT;
ALTER TABLE lb_subscriptions ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_subscriptions_stripe_id
  ON lb_subscriptions(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_subscriptions_paystack_code
  ON lb_subscriptions(paystack_subscription_code) WHERE paystack_subscription_code IS NOT NULL;

-- One profile row per user (artist details captured at sign-up).
CREATE TABLE IF NOT EXISTS lb_profiles (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT '',
  artist_name TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  influences TEXT NOT NULL DEFAULT '',
  experience TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add avatar_url for profiles created before this column existed.
ALTER TABLE lb_profiles ADD COLUMN IF NOT EXISTS avatar_url TEXT NOT NULL DEFAULT '';

-- Public @username handle (used to find artists in the gift picker). Globally
-- unique, case-insensitive. Backfilled for existing rows by migrate.js.
ALTER TABLE lb_profiles ADD COLUMN IF NOT EXISTS username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_profiles_username
  ON lb_profiles(LOWER(username)) WHERE username IS NOT NULL AND username <> '';

-- When the handle was last changed, to rate-limit renames (once / 30 days).
ALTER TABLE lb_profiles ADD COLUMN IF NOT EXISTS username_updated_at TIMESTAMPTZ;

-- Playback releases and tracks. Audio is stored outside Postgres; the database
-- keeps ownership, ordering, metadata, and the unguessable public share token.
CREATE TABLE IF NOT EXISTS lb_playback_releases (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  release_type TEXT NOT NULL DEFAULT 'single',
  cover_url TEXT NOT NULL DEFAULT '',
  cover_public_id TEXT NOT NULL DEFAULT '',
  share_token TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lb_playback_release_type CHECK (release_type IN ('single', 'album'))
);

CREATE TABLE IF NOT EXISTS lb_playback_tracks (
  id BIGSERIAL PRIMARY KEY,
  release_id BIGINT NOT NULL REFERENCES lb_playback_releases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  audio_data BYTEA NOT NULL DEFAULT decode('', 'hex'),
  audio_mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  audio_public_id TEXT NOT NULL DEFAULT '',
  file_size BIGINT NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  track_number INTEGER NOT NULL DEFAULT 1,
  play_count BIGINT NOT NULL DEFAULT 0,
  mix_settings JSONB NOT NULL DEFAULT '{"lowDb":0,"midDb":0,"highDb":0,"bypass":false}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE lb_playback_releases ADD COLUMN IF NOT EXISTS cover_public_id TEXT NOT NULL DEFAULT '';
ALTER TABLE lb_playback_tracks ADD COLUMN IF NOT EXISTS audio_public_id TEXT NOT NULL DEFAULT '';
ALTER TABLE lb_playback_tracks ADD COLUMN IF NOT EXISTS audio_data BYTEA NOT NULL DEFAULT decode('', 'hex');
ALTER TABLE lb_playback_tracks ADD COLUMN IF NOT EXISTS audio_mime_type TEXT NOT NULL DEFAULT 'audio/mpeg';
ALTER TABLE lb_playback_tracks ADD COLUMN IF NOT EXISTS play_count BIGINT NOT NULL DEFAULT 0;
ALTER TABLE lb_playback_tracks ADD COLUMN IF NOT EXISTS mix_settings JSONB NOT NULL DEFAULT '{"lowDb":0,"midDb":0,"highDb":0,"bypass":false}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_lb_playback_releases_user ON lb_playback_releases(user_id, position, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_playback_tracks_release ON lb_playback_tracks(release_id, track_number);

-- Private Vocal Engine outputs, owned by the account that requested them.
CREATE TABLE IF NOT EXISTS lb_vocal_generations (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Vocal take',
  processing_mode TEXT NOT NULL CHECK (processing_mode IN ('voice_conversion', 'vocal_isolation')),
  voice_id TEXT,
  voice_name TEXT,
  pitch_shift_semitones SMALLINT NOT NULL DEFAULT 0 CHECK (pitch_shift_semitones BETWEEN -12 AND 12),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 1 AND 60),
  audio_data BYTEA NOT NULL,
  audio_mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  file_size BIGINT NOT NULL CHECK (file_size BETWEEN 1 AND 52428800),
  credits_charged INTEGER NOT NULL CHECK (credits_charged > 0),
  provider_cost_estimate_usd NUMERIC(10,4) NOT NULL DEFAULT 0,
  model_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_vocal_generations_user_created
  ON lb_vocal_generations(user_id, created_at DESC);

-- AI Assistant audit log. Deliberately minimal: who asked, which lyric, which
-- action, which provider, and when — never the request text or model reply,
-- since the lyric itself already lives in lb_lyrics.
CREATE TABLE IF NOT EXISTS lb_ai_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  lyric_id BIGINT REFERENCES lb_lyrics(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'mock',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_ai_requests_user ON lb_ai_requests(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS lb_lyrics (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Untitled',
  body TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Password reset tokens (hashed). Single-use, short-lived.
CREATE TABLE IF NOT EXISTS lb_reset_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lb_lyrics_user_updated ON lb_lyrics(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_reset_tokens_user ON lb_reset_tokens(user_id);

-- Creator Access recipient addresses are encrypted at rest; hashes support
-- email-bound redemption without retaining invitation tokens.
CREATE TABLE IF NOT EXISTS lb_creator_access_campaigns (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  created_by BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lb_creator_access_invites (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES lb_creator_access_campaigns(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  recipient_email_encrypted TEXT,
  email_status TEXT NOT NULL DEFAULT 'not_sent',
  email_sent_at TIMESTAMPTZ,
  resend_email_id TEXT,
  redeemed_at TIMESTAMPTZ,
  redeemed_by_user_id BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, email_hash)
);
ALTER TABLE lb_creator_access_invites ADD COLUMN IF NOT EXISTS recipient_email_encrypted TEXT;
ALTER TABLE lb_creator_access_invites ADD COLUMN IF NOT EXISTS email_status TEXT NOT NULL DEFAULT 'not_sent';
ALTER TABLE lb_creator_access_invites ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;
ALTER TABLE lb_creator_access_invites ADD COLUMN IF NOT EXISTS resend_email_id TEXT;
UPDATE lb_creator_access_invites
   SET email_status = 'unknown'
 WHERE recipient_email_encrypted IS NULL
   AND email_status = 'not_sent';
CREATE INDEX IF NOT EXISTS idx_lb_creator_access_invites_active_email
  ON lb_creator_access_invites(email_hash, expires_at) WHERE redeemed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_creator_access_invites_resend_email_id
  ON lb_creator_access_invites(resend_email_id) WHERE resend_email_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lb_creator_access_email_events (
  id BIGSERIAL PRIMARY KEY,
  invite_id BIGINT NOT NULL REFERENCES lb_creator_access_invites(id) ON DELETE CASCADE,
  resend_event_id TEXT NOT NULL UNIQUE,
  resend_email_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_creator_access_email_events_invite_time
  ON lb_creator_access_email_events(invite_id, occurred_at DESC);

-- Creator updates (artist of the week, new release, custom notes). Separate
-- from invitation campaigns so delivery counts never mix with signup funnels.
CREATE TABLE IF NOT EXISTS lb_marketing_campaigns (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  artist_name TEXT,
  feature_title TEXT,
  body TEXT NOT NULL,
  cta_url TEXT,
  cta_label TEXT,
  image_url TEXT,
  created_by BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE lb_marketing_campaigns ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE TABLE IF NOT EXISTS lb_marketing_recipients (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES lb_marketing_campaigns(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,
  recipient_email_encrypted TEXT NOT NULL,
  email_status TEXT NOT NULL DEFAULT 'pending',
  email_sent_at TIMESTAMPTZ,
  resend_email_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, email_hash)
);
CREATE INDEX IF NOT EXISTS idx_lb_marketing_recipients_email_hash
  ON lb_marketing_recipients(email_hash);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_marketing_recipients_resend_email_id
  ON lb_marketing_recipients(resend_email_id) WHERE resend_email_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lb_marketing_email_events (
  id BIGSERIAL PRIMARY KEY,
  recipient_id BIGINT NOT NULL REFERENCES lb_marketing_recipients(id) ON DELETE CASCADE,
  resend_event_id TEXT NOT NULL UNIQUE,
  resend_email_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_marketing_email_events_recipient_time
  ON lb_marketing_email_events(recipient_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS lb_marketing_unsubscribes (
  email_hash TEXT PRIMARY KEY,
  unsubscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Collaborators on a lyric (sharing). One row per invited email per lyric.
-- Handles both registered users (user_id set) and people who have no account
-- yet (user_id stays NULL until they sign up with the invited email).
-- Access to a lyric = owner OR a row here with status='accepted'.
CREATE TABLE IF NOT EXISTS lb_lyric_collaborators (
  id BIGSERIAL PRIMARY KEY,
  lyric_id BIGINT NOT NULL REFERENCES lb_lyrics(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES lb_users(id) ON DELETE CASCADE,
  invited_email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'editor',      -- 'viewer' | 'editor'
  status TEXT NOT NULL DEFAULT 'pending',   -- 'pending' | 'accepted'
  token_hash TEXT,                          -- hashed accept-link token (cleared on accept)
  expires_at TIMESTAMPTZ,
  invited_by BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ
);

-- One invite per (lyric, email), case-insensitive.
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_collab_lyric_email
  ON lb_lyric_collaborators(lyric_id, LOWER(invited_email));
CREATE INDEX IF NOT EXISTS idx_lb_collab_user ON lb_lyric_collaborators(user_id);
CREATE INDEX IF NOT EXISTS idx_lb_collab_email ON lb_lyric_collaborators(LOWER(invited_email));
CREATE INDEX IF NOT EXISTS idx_lb_collab_lyric ON lb_lyric_collaborators(lyric_id);

-- Real-time editing (Layer 2): the binary Yjs (CRDT) document state for a lyric.
-- This is the authoritative state for live collaboration. The plaintext mirror
-- in lb_lyrics.title/body is kept in sync on every debounced save so the REST
-- API, sidebar list, and rhyme/rhythm tools keep working unchanged.
CREATE TABLE IF NOT EXISTS lb_lyric_docs (
  lyric_id BIGINT PRIMARY KEY REFERENCES lb_lyrics(id) ON DELETE CASCADE,
  state BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Gift Me (Stripe Connect). Additive — the Community Hub and existing Lyric Book
-- flow are untouched. One connected Stripe Express account per user who wants to
-- RECEIVE gifts; Stripe handles KYC + bank payouts, so DabzAudio never holds funds.
CREATE TABLE IF NOT EXISTS lb_stripe_accounts (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  stripe_account_id TEXT NOT NULL,
  charges_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  payouts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  details_submitted BOOLEAN NOT NULL DEFAULT FALSE,
  country TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_stripe_account_id
  ON lb_stripe_accounts(stripe_account_id);

-- A gift from one artist to another (typically a collaborator on a lyric).
-- amount_cents is the gross charged to the sender; fee_cents is the optional
-- DabzAudio platform fee; the remainder is transferred to the recipient's
-- connected account and paid out to their bank by Stripe.
CREATE TABLE IF NOT EXISTS lb_gifts (
  id BIGSERIAL PRIMARY KEY,
  from_user_id BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,
  to_user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  lyric_id BIGINT REFERENCES lb_lyrics(id) ON DELETE SET NULL,
  amount_cents BIGINT NOT NULL,
  fee_cents BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',   -- 'pending' | 'paid' | 'failed'
  stripe_checkout_session_id TEXT,
  stripe_payment_intent_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lb_gifts_to ON lb_gifts(to_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_gifts_from ON lb_gifts(from_user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_gifts_checkout
  ON lb_gifts(stripe_checkout_session_id) WHERE stripe_checkout_session_id IS NOT NULL;

-- Invoicing. A Lyric Book user (from_user_id) bills anyone by email — the
-- recipient does NOT need a DabzAudio account. The recipient can "honor" the
-- invoice by paying online (funds route to the sender's connected account minus
-- the DabzAudio platform fee), by uploading proof of an offline payment, or the
-- sender can manually mark it honored. Tax is the sender's own liability; we
-- compute and display it (none / VAT-exclusive / VAT-inclusive) but DabzAudio is
-- a tool, not the merchant of record.
CREATE TABLE IF NOT EXISTS lb_invoices (
  id BIGSERIAL PRIMARY KEY,
  from_user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  to_user_id BIGINT REFERENCES lb_users(id) ON DELETE SET NULL,  -- set if the payer has an account
  to_email TEXT NOT NULL,
  cc_email TEXT,
  to_name TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'gbp',
  note TEXT NOT NULL DEFAULT '',
  tax_mode TEXT NOT NULL DEFAULT 'none',      -- 'none' | 'exclusive' | 'inclusive'
  tax_rate_bps INTEGER NOT NULL DEFAULT 0,    -- e.g. 2000 = 20%
  tax_label TEXT NOT NULL DEFAULT 'VAT',
  subtotal_cents BIGINT NOT NULL DEFAULT 0,   -- sum of line items (goods/services)
  tax_cents BIGINT NOT NULL DEFAULT 0,
  total_cents BIGINT NOT NULL DEFAULT 0,      -- amount the payer owes
  fee_cents BIGINT NOT NULL DEFAULT 0,        -- DabzAudio platform fee if paid online
  status TEXT NOT NULL DEFAULT 'draft',       -- draft|sent|viewed|awaiting_confirmation|honored|cancelled
  honored_method TEXT,                        -- 'online' | 'manual' | 'proof'
  honored_seen BOOLEAN NOT NULL DEFAULT FALSE,-- sender has seen the "honored" notification
  public_token TEXT,                          -- unguessable token for the public pay/honor link
  due_date DATE,
  stripe_checkout_session_id TEXT,
  stripe_payment_intent_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  honored_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lb_invoices_from ON lb_invoices(from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_invoices_to_email ON lb_invoices(LOWER(to_email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_invoices_token
  ON lb_invoices(public_token) WHERE public_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS lb_invoice_items (
  id BIGSERIAL PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES lb_invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL DEFAULT '',
  quantity NUMERIC NOT NULL DEFAULT 1,
  unit_cents BIGINT NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lb_invoice_items_invoice ON lb_invoice_items(invoice_id, position);

-- Proof-of-payment uploads for an invoice (e.g. a bank-transfer receipt image).
CREATE TABLE IF NOT EXISTS lb_invoice_proofs (
  id BIGSERIAL PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES lb_invoices(id) ON DELETE CASCADE,
  file_url TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  uploaded_by_email TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_invoice_proofs_invoice ON lb_invoice_proofs(invoice_id, created_at DESC);

-- =============================== Paystack (Naira) ============================
-- Second payment rail for African (NGN) users, chosen by currency: NGN routes
-- to Paystack, GBP/USD/EUR stay on Stripe. Like Stripe Connect, Paystack is the
-- regulated fund-holder — an artist links their Nigerian bank via a Paystack
-- *subaccount* and Paystack settles their share straight to that bank. DabzAudio
-- never holds the money; the platform fee is the subaccount's percentage_charge.
CREATE TABLE IF NOT EXISTS lb_paystack_accounts (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  subaccount_code TEXT NOT NULL,
  business_name TEXT NOT NULL DEFAULT '',
  bank_code TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'ngn',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lb_paystack_subaccount
  ON lb_paystack_accounts(subaccount_code);

-- Which rail each gift/invoice used, plus the Paystack transaction reference so
-- the webhook can reconcile a NGN payment back to its row.
ALTER TABLE lb_gifts ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE lb_gifts ADD COLUMN IF NOT EXISTS paystack_reference TEXT;
CREATE INDEX IF NOT EXISTS idx_lb_gifts_paystack_ref ON lb_gifts(paystack_reference) WHERE paystack_reference IS NOT NULL;

ALTER TABLE lb_invoices ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'stripe';
ALTER TABLE lb_invoices ADD COLUMN IF NOT EXISTS paystack_reference TEXT;
ALTER TABLE lb_invoices ADD COLUMN IF NOT EXISTS cc_email TEXT;
CREATE INDEX IF NOT EXISTS idx_lb_invoices_paystack_ref ON lb_invoices(paystack_reference) WHERE paystack_reference IS NOT NULL;

-- =============================== Music Contracts =============================
-- Phase 1: create and store music-rights contracts with named signers.
-- Future phases will add email signing requests, PDF generation, and completion.
CREATE TABLE IF NOT EXISTS lb_contracts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  song_title TEXT NOT NULL DEFAULT '',
  artist_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  territory TEXT NOT NULL DEFAULT 'Worldwide',
  governing_law TEXT NOT NULL DEFAULT '',
  effective_date DATE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE lb_contracts ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_lb_contracts_user_updated ON lb_contracts(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS lb_contract_signers (
  id BIGSERIAL PRIMARY KEY,
  contract_id BIGINT NOT NULL REFERENCES lb_contracts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  master_share_percent INTEGER NOT NULL DEFAULT 0,
  publishing_share_percent INTEGER NOT NULL DEFAULT 0,
  signing_token TEXT NOT NULL UNIQUE,
  signed_at TIMESTAMPTZ,
  signature_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_contract_signers_contract ON lb_contract_signers(contract_id);

-- Add signature image storage to existing contract signer rows.
ALTER TABLE lb_contract_signers ADD COLUMN IF NOT EXISTS signature_url TEXT;

-- Transfer a file: temporary file storage with retained sender history.
CREATE TABLE IF NOT EXISTS lb_schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lb_transfers (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  message TEXT NOT NULL DEFAULT '',
  total_bytes BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploading',
  download_count INTEGER NOT NULL DEFAULT 0,
  last_notified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lb_transfer_status CHECK (status IN ('uploading', 'ready'))
);
ALTER TABLE lb_transfers ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE lb_transfers DROP CONSTRAINT IF EXISTS lb_transfer_status;
ALTER TABLE lb_transfers ADD CONSTRAINT lb_transfer_status CHECK (status IN ('uploading', 'ready', 'expired'));

DO $transfer_expiry_migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM lb_schema_migrations WHERE name = 'transfer-expiry-four-days') THEN
    UPDATE lb_transfers
       SET completed_at = COALESCE(completed_at, expires_at - INTERVAL '7 days'),
           expires_at = expires_at - INTERVAL '3 days'
     WHERE status = 'ready';
    INSERT INTO lb_schema_migrations (name) VALUES ('transfer-expiry-four-days');
  END IF;
END;
$transfer_expiry_migration$;

CREATE TABLE IF NOT EXISTS lb_transfer_files (
  id BIGSERIAL PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES lb_transfers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size BIGINT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  storage_key TEXT NOT NULL DEFAULT '',
  upload_id TEXT NOT NULL DEFAULT '',
  completed BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS lb_transfer_recipients (
  id BIGSERIAL PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES lb_transfers(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  notified_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS lb_transfer_downloads (
  id BIGSERIAL PRIMARY KEY,
  transfer_id BIGINT NOT NULL REFERENCES lb_transfers(id) ON DELETE CASCADE,
  file_names TEXT[] NOT NULL,
  download_type TEXT NOT NULL CHECK (download_type IN ('file', 'zip')),
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_transfers_user ON lb_transfers(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_transfers_expiry ON lb_transfers(expires_at);
CREATE INDEX IF NOT EXISTS idx_lb_transfer_files_transfer ON lb_transfer_files(transfer_id);
CREATE INDEX IF NOT EXISTS idx_lb_transfer_recipients_transfer ON lb_transfer_recipients(transfer_id);
CREATE INDEX IF NOT EXISTS idx_lb_transfer_downloads_transfer ON lb_transfer_downloads(transfer_id, downloaded_at DESC);
ALTER TABLE lb_transfers ADD COLUMN IF NOT EXISTS download_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE lb_transfers ADD COLUMN IF NOT EXISTS last_notified_at TIMESTAMPTZ;

-- ---------------------------------------------------------------------
-- Legacy subscription tier metadata and Lyric Book AI credits.
-- New subscriptions use Standard; the legacy tier column is retained so old
-- billing records and webhook events remain readable.
-- ---------------------------------------------------------------------
ALTER TABLE lb_subscriptions ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'standard';
DO $$ BEGIN
  ALTER TABLE lb_subscriptions ADD CONSTRAINT lb_subscription_tier CHECK (tier IN ('standard', 'pro'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Current balances. monthly_credits is the membership allowance for monthly_period
-- (YYYY-MM) and does not roll over; purchased_credits never expire.
CREATE TABLE IF NOT EXISTS lb_credits (
  user_id BIGINT PRIMARY KEY REFERENCES lb_users(id) ON DELETE CASCADE,
  monthly_credits INTEGER NOT NULL DEFAULT 0 CHECK (monthly_credits >= 0),
  monthly_period TEXT NOT NULL DEFAULT '',
  purchased_credits INTEGER NOT NULL DEFAULT 0 CHECK (purchased_credits >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audit trail of every credit movement (positive = added, negative = spent).
CREATE TABLE IF NOT EXISTS lb_credit_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('allowance', 'topup', 'spend', 'refund', 'adjust')),
  amount INTEGER NOT NULL,
  bucket TEXT NOT NULL DEFAULT 'monthly' CHECK (bucket IN ('monthly', 'purchased')),
  ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_credit_ledger_user ON lb_credit_ledger(user_id, created_at DESC);

-- One row per credit pack purchase; the unique reference makes fulfilment idempotent.
CREATE TABLE IF NOT EXISTS lb_credit_orders (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  pack TEXT NOT NULL,
  credits INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'paystack')),
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lb_credit_orders_user ON lb_credit_orders(user_id, created_at DESC);

-- Measured model usage, so credit prices can be tuned against real cost.
-- Stores token counts and estimated cost only — never prompts or replies.
CREATE TABLE IF NOT EXISTS lb_ai_usage (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES lb_users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  action TEXT NOT NULL,
  model_tier TEXT NOT NULL,
  provider TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  credits INTEGER NOT NULL DEFAULT 0,
  est_cost_micro_usd INTEGER NOT NULL DEFAULT 0,
  ok BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lb_ai_usage_user_day ON lb_ai_usage(user_id, action, created_at DESC);

-- First-party product analytics. Aggregate counts only: no IP, email, or user agent.
CREATE TABLE IF NOT EXISTS lb_analytics_events (
  id BIGSERIAL PRIMARY KEY,
  product TEXT NOT NULL,
  event_name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  visitor_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT lb_analytics_product CHECK (product IN ('site', 'lyric_book', 'hub', 'key_scan')),
  CONSTRAINT lb_analytics_event CHECK (event_name IN (
    'page_view', 'click', 'key_scan', 'playback_play', 'listen', 'create_account', 'tool_open'
  ))
);
CREATE INDEX IF NOT EXISTS idx_lb_analytics_events_created
  ON lb_analytics_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lb_analytics_events_product_event_time
  ON lb_analytics_events(product, event_name, created_at DESC);
