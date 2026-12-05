// Twilio adapter (Programmable Messaging REST API). Secrets: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// optionally TWILIO_MESSAGING_SERVICE_SID (set with `npx wrangler secret put`). No SDK: one fetch call.
//
// Each shop texts from its own name (a UK alphanumeric sender ID), sent as `From` without a Messaging Service:
// a Messaging Service holds only one alphanumeric sender, and a `From` sent with one must be in its pool.
// The fallback send (when a shop's name is refused) goes through the Messaging Service if one is set
// (its pool holds TCF's sender), otherwise from "TCF".
import type { Env } from '../env.ts';
import type { SmsProvider, SmsResult } from './provider.ts';

// Twilio error codes that mean "this sender can't be used" and nothing was sent: try the fallback sender.
// 21212 invalid or blocked From, 21267 alphanumeric sender not allowed on this account (trial),
// 21606 From not valid for this destination, 21612 this To/From pair can't be sent.
const SENDER_REFUSED = new Set([21212, 21267, 21606, 21612]);

export function twilioProvider(env: Env): SmsProvider {
  return {
    name: 'twilio',
    async send(m): Promise<SmsResult> {
      const sid = env.TWILIO_ACCOUNT_SID;
      const token = env.TWILIO_AUTH_TOKEN;
      if (!sid || !token) return { ok: false, providerId: null, error: 'twilio_not_configured' };
      const form = new URLSearchParams({ To: m.to, Body: m.body });
      if (m.fallback && env.TWILIO_MESSAGING_SERVICE_SID) form.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
      else form.set('From', m.from);
      let res: Response;
      try {
        res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
          method: 'POST',
          headers: {
            authorization: 'Basic ' + btoa(`${sid}:${token}`),
            'content-type': 'application/x-www-form-urlencoded'
          },
          body: form.toString(),
          signal: AbortSignal.timeout(10_000)
        });
      } catch {
        // Timed out or no connection: we can't tell if it went, so it is never retried (one text per ticket).
        return { ok: false, providerId: null, error: 'network' };
      }
      const data = (await res.json().catch(() => ({}))) as { sid?: string; code?: number; price?: string | null };
      if (res.ok && data.sid) {
        const price = data.price != null ? Math.abs(Number(data.price)) : undefined;
        return { ok: true, providerId: data.sid, cost: Number.isFinite(price) ? price : undefined };
      }
      const code = Number(data.code) || res.status;
      return { ok: false, providerId: null, error: `twilio_${code}`, senderRefused: SENDER_REFUSED.has(code) };
    }
  };
}
