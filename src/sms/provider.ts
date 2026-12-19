// SMS provider adapter (§8): send({to, from, body, shopId, ticketId}) → {ok, providerId, cost?}.
// Twilio first; "fake" (the default in wrangler.jsonc) records texts instead of sending them.
// Keys live in Wrangler secrets, never in code.
import type { Env } from '../env.ts';
import { twilioProvider } from './twilio.ts';

export interface SmsMessage {
  to: string; from: string; body: string; shopId: string; ticketId: string;
  /** The shop's own sender was refused: send from the backup sender ("Chairline") instead. */
  fallback?: boolean;
}

export interface SmsResult {
  ok: boolean;
  providerId: string | null;
  cost?: number;
  /** Short reason when not ok (never includes the phone number). */
  error?: string;
  /** The sender ID was refused (try the fallback sender once). */
  senderRefused?: boolean;
}

export interface SmsProvider { name: string; send(m: SmsMessage): Promise<SmsResult> }

/** Texts the fake provider "sent" (tests and local dev read this). */
export const fakeOutbox: SmsMessage[] = [];

let fakeSeq = 0;
export const fakeProvider: SmsProvider = {
  name: 'fake',
  async send(m) {
    fakeOutbox.push(m);
    if (fakeOutbox.length > 500) fakeOutbox.shift();
    // Logs only the last 3 digits of the number.
    console.log(`[fake sms] from ${m.from} to …${m.to.slice(-3)}: ${m.body}`);
    return { ok: true, providerId: `fake-${Date.now().toString(36)}-${++fakeSeq}` };
  }
};

export function getProvider(env: Env): SmsProvider {
  return env.SMS_PROVIDER === 'twilio' ? twilioProvider(env) : fakeProvider;
}
