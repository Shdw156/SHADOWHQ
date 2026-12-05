// Bindings and secrets. Secrets are set with `npx wrangler secret put NAME` (never in code).
export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_DOMAIN: string;
  SMS_PROVIDER?: string; // 'twilio' | 'fake'
  TCF_CONTACT_URL?: string;
  SESSION_SECRET: string;
  TCF_ADMIN_EMAIL?: string;
  TCF_ADMIN_PASSWORD_HASH?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_MESSAGING_SERVICE_SID?: string;
  TEST_PHONE_ALLOWLIST?: string;
  CF_ACCOUNT_ID?: string; // optional: request counts in /tcf (Account Analytics read token)
  CF_ANALYTICS_TOKEN?: string;
  /** Tests only: lets a request set the clock with an x-test-now header. Never set in production. */
  TEST_CLOCK?: string;
}
