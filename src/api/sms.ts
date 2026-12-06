// Twilio delivery reports (status callbacks). Each text asks Twilio to POST here as its status changes
// (queued → sent → delivered, or undelivered / failed). Only a text that didn't arrive is recorded: one
// `sms_undelivered` event per ticket, shown in TCF admin. Nothing about the guest is stored (no number, no body).
import { Hono } from 'hono';
import type { AppEnv } from './util.ts';
import { nowOf } from './util.ts';
import { newId } from '../lib/crypto.ts';
import { iso } from '../lib/time.ts';
import { STATUS_PATH, twilioSignatureOk } from '../sms/twilio.ts';

export const sms = new Hono<AppEnv>();

const DAY = 86_400_000;
// The network blocked the shop's name as sender after Twilio accepted the text (DECISIONS.md, Phase 6).
// Recorded as a refused name too, so TCF admin shows NAME REFUSED for the shop.
const NAME_BLOCKED = new Set([30041, 30042]);

sms.post(STATUS_PATH, async (c) => {
  const token = c.env.TWILIO_AUTH_TOKEN;
  if (!token) return c.json({ error: 'not_found' }, 404);
  const text = await c.req.text();
  if (text.length > 20_000) return c.json({ error: 'too_large' }, 413);
  const params = [...new URLSearchParams(text)];
  if (!(await twilioSignatureOk(token, c.req.url, params, c.req.header('x-twilio-signature') ?? ''))) {
    return c.json({ error: 'forbidden' }, 403);
  }
  const p = Object.fromEntries(params);
  if (c.env.TWILIO_ACCOUNT_SID && p.AccountSid && p.AccountSid !== c.env.TWILIO_ACCOUNT_SID) return c.json({ error: 'forbidden' }, 403);
  const shopId = new URL(c.req.url).searchParams.get('shop') ?? '';
  const status = p.MessageStatus ?? p.SmsStatus ?? '';
  // Delivered, sent, queued…: nothing to record (and nothing to write).
  if ((status !== 'undelivered' && status !== 'failed') || !p.MessageSid || !shopId) return c.body(null, 204);
  const db = c.env.DB;
  const now = nowOf(c);
  const log = await db.prepare(`SELECT ticket_id, kind FROM text_log WHERE shop_id = ? AND created_at >= ? AND provider_id = ?`)
    .bind(shopId, iso(now - 7 * DAY), p.MessageSid).first<{ ticket_id: string; kind: string }>();
  if (!log) return c.body(null, 204); // not ours, or too old
  const code = Number(p.ErrorCode) || null;
  // Once per ticket, however many times Twilio reports it.
  const once = (type: string, data: unknown) => db.prepare(`INSERT INTO events (id, shop_id, ticket_id, type, data, created_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM events WHERE shop_id = ? AND ticket_id = ? AND type = ?)`)
    .bind(newId('evt'), shopId, log.ticket_id, type, JSON.stringify(data), iso(now), shopId, log.ticket_id, type);
  const stmts = [once('sms_undelivered', { status, code, kind: log.kind })];
  if (code != null && NAME_BLOCKED.has(code)) stmts.push(once('sms_sender_refused', { error: `twilio_${code}`, later: true }));
  await db.batch(stmts);
  return c.body(null, 204);
});
