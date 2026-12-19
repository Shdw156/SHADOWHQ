// Bindings and secrets. Secrets are set with `npx wrangler secret put NAME` (never in code).
export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_DOMAIN: string;
  SMS_PROVIDER?: string; // 'twilio' | 'fake'
  TCF_CONTACT_URL?: string;
  /** Who provides Chairline, shown on every salon's privacy page (the law asks for a name, a postal address and an
   *  email). Name and address are personal, so they're set in Cloudflare as secrets, never in this repo. A sole
   *  trader: OPERATOR_NAME "Jane Doe" + OPERATOR_TRADING_AS "shdw.studios". A company later: OPERATOR_NAME
   *  "Example Ltd (company 12345678)" and OPERATOR_TRADING_AS empty. */
  OPERATOR_NAME?: string;
  OPERATOR_TRADING_AS?: string;
  OPERATOR_ADDRESS?: string;
  OPERATOR_EMAIL?: string;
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
