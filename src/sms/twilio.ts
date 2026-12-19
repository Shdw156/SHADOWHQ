// Twilio adapter (Programmable Messaging REST API). Secrets: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
// optionally TWILIO_MESSAGING_SERVICE_SID (set with `npx wrangler secret put`). No SDK: one fetch call.
//
// Each shop texts from its own name (a UK alphanumeric sender ID), sent as `From` without a Messaging Service:
// a Messaging Service holds only one alphanumeric sender, and a `From` sent with one must be in its pool.
// The fallback send (when a shop's name is refused) goes through the Messaging Service if one is set
// (its pool holds the backup sender), otherwise from "Chairline".
import type { Env } from '../env.ts';
import type { SmsProvider, SmsResult } from './provider.ts';
import { hmacSha1Base64, timingSafeEqual } from '../lib/crypto.ts';

/** Where Twilio sends each text's delivery report (status callback). The shop id rides in the query string, which
 * Twilio signs along with everything else. */
export const STATUS_PATH = '/api/sms/twilio/status';

export function statusCallbackUrl(env: Env, shopId: string): string | null {
  const d = env.APP_DOMAIN;
  if (!d || /^(localhost|127\.)/.test(d)) return null; // Twilio can't reach a laptop
  return `https://${d}${STATUS_PATH}?shop=${encodeURIComponent(shopId)}`;
}

/**
 * Checks X-Twilio-Signature on a form POST: Base64 HMAC-SHA1, keyed with the Auth Token, of the full URL
 * followed by every POST parameter, sorted by name, as name then value with nothing between (Twilio's
 * webhook security docs). Like Twilio's own libraries, the URL is tried as given and with the default port
 * added or removed, since a proxy can change that part.
 */
export async function twilioSignatureOk(authToken: string, url: string, params: [string, string][], signature: string): Promise<boolean> {
  if (!authToken || !signature) return false;
  const data = [...params].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => k + v).join('');
  for (const u of urlVariants(url)) {
    if (timingSafeEqual(await hmacSha1Base64(authToken, u + data), signature)) return true;
  }
  return false;
}

function urlVariants(url: string): string[] {
  let u: URL;
  try { u = new URL(url); } catch { return [url]; }
  const port = u.protocol === 'https:' ? '443' : '80';
  const rest = u.pathname + u.search;
  const withPort = `${u.protocol}//${u.hostname}:${u.port || port}${rest}`;
  const withoutPort = `${u.protocol}//${u.hostname}${rest}`;
  return [...new Set([url, withoutPort, withPort])];
}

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
      // Ask for a delivery report, so a text the network didn't deliver shows in TCF admin.
      const callback = statusCallbackUrl(env, m.shopId);
      if (callback) form.set('StatusCallback', callback);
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
