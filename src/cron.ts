// Cron Trigger, every 15 minutes (UTC). Each step is shop-scoped or touches only rows it is meant to.
//  1. End of day (§7.7): at closing + 60 min, open tickets and bookings not yet seated → expired. A guest still
//     marked "in the chair" from an earlier day is closed as done (it never counts towards the averages).
//  2. Texts (§7.5): the near text and the booking reminder for any shop with a guest waiting for one.
//  3. Privacy (§9): phone numbers nulled and names cut to the first name 30 days after the ticket closed;
//     the provider's message id cleared from text_log after 30 days.
//  4. Clean-up: pairing codes and never-collected screens after a day; old rate-limit counters.
import type { Env } from './env.ts';
import { dayWindow } from './data/context.ts';
import type { HoursRow } from './data/context.ts';
import { addDays, iso, localDate } from './lib/time.ts';
import { newId } from './lib/crypto.ts';
import { runTextChecks } from './sms/texts.ts';
import type { TextOutcome } from './sms/texts.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const RETENTION_DAYS = 30;
export const END_OF_DAY_MINUTES = 60;
const REMINDER_WINDOW_MINUTES = 61;

export interface CronReport {
  expired: number; autoDone: number; texts: TextOutcome[]; phonesCleared: number; namesTrimmed: number;
  textLogCleared: number; pairCodesDeleted: number; screensDeleted: number; rateLimitsDeleted: number;
}

export async function runCron(env: Env, now: number): Promise<CronReport> {
  const db = env.DB;
  const report: CronReport = {
    expired: 0, autoDone: 0, texts: [], phonesCleared: 0, namesTrimmed: 0,
    textLogCleared: 0, pairCodesDeleted: 0, screensDeleted: 0, rateLimitsDeleted: 0
  };
  const steps: [string, () => Promise<void>][] = [
    ['end of day', () => endOfDay(db, now, report)],
    ['texts', () => texts(env, now, report)],
    ['privacy', () => privacy(db, now, report)],
    ['clean-up', () => cleanUp(db, now, report)]
  ];
  for (const [name, step] of steps) {
    // One step failing never stops the others (the privacy step must always run).
    try { await step(); } catch (e) { console.error(`cron ${name} failed`, e); }
  }
  return report;
}

interface ShopTz { id: string; timezone: string | null }

async function shopsWithHours(db: D1Database, now: number) {
  const [shopsR, hoursR] = await db.batch([
    db.prepare('SELECT id, timezone FROM shops'),
    db.prepare('SELECT shop_id, weekday, opens, closes FROM hours')
  ]);
  const shops = shopsR.results as unknown as ShopTz[];
  const hours = new Map<string, HoursRow[]>();
  for (const h of hoursR.results as unknown as (HoursRow & { shop_id: string })[]) {
    (hours.get(h.shop_id) ?? hours.set(h.shop_id, []).get(h.shop_id)!).push(h);
  }
  const todays = [...new Set(shops.map((s) => localDate(now, s.timezone || 'Europe/London')))];
  const closedR = await db.prepare(`SELECT shop_id, date FROM closures WHERE date IN (${todays.map(() => '?').join(',') || "''"})`)
    .bind(...todays).all<{ shop_id: string; date: string }>();
  const closed = new Set(closedR.results.map((r) => `${r.shop_id}|${r.date}`));
  return { shops, hours, closed };
}

async function endOfDay(db: D1Database, now: number, report: CronReport): Promise<void> {
  const { shops, hours, closed } = await shopsWithHours(db, now);
  for (const s of shops) {
    const tz = s.timezone || 'Europe/London';
    const today = localDate(now, tz);
    const win = dayWindow(hours.get(s.id) ?? [], closed.has(`${s.id}|${today}`) ? new Set([today]) : new Set(), today, tz);
    // Today's line closes at closing + 60 min; anything left from an earlier day closes at once.
    const lastDay = win && now >= win.closesAt + END_OF_DAY_MINUTES * MIN ? today : addDays(today, -1);
    const [exp, seated] = await db.batch([
      // `+day` keeps SQLite on the (shop_id, status) index, so only open tickets are read, never the shop's history.
      db.prepare(`UPDATE tickets SET status = 'expired', closed_at = ? WHERE shop_id = ? AND +day <= ?
          AND status IN ('waiting','near','called','booked') RETURNING id`).bind(iso(now), s.id, lastDay),
      db.prepare(`UPDATE tickets SET status = 'done', closed_at = ? WHERE shop_id = ? AND +day < ? AND status = 'seated' RETURNING id`)
        .bind(iso(now), s.id, today)
    ]);
    const n = exp.results.length;
    const m = seated.results.length;
    if (n + m > 0) {
      await db.prepare(`INSERT INTO events (id, shop_id, ticket_id, type, data, created_at) VALUES (?, ?, NULL, 'day_closed', ?, ?)`)
        .bind(newId('evt'), s.id, JSON.stringify({ expired: n, closedSeated: m, day: lastDay }), iso(now)).run();
    }
    report.expired += n;
    report.autoDone += m;
  }
}

async function texts(env: Env, now: number, report: CronReport): Promise<void> {
  const db = env.DB;
  const shops = (await db.prepare('SELECT id FROM shops').all<{ id: string }>()).results;
  if (!shops.length) return;
  // Which shops have someone who might be due a text: one small indexed query per shop, in one round trip.
  // (`+phone` keeps SQLite off the phone index, which holds a month of closed tickets; these use the status/booking indexes.)
  const checks = await db.batch(shops.map((s) => db.prepare(`SELECT
      EXISTS (SELECT 1 FROM tickets WHERE shop_id = ?1 AND status = 'waiting' AND near_sent_at IS NULL AND +phone IS NOT NULL)
      OR EXISTS (SELECT 1 FROM tickets WHERE shop_id = ?1 AND booked_at > ?2 AND booked_at <= ?3 AND status = 'booked'
        AND near_sent_at IS NULL AND +phone IS NOT NULL) AS due`).bind(s.id, iso(now), iso(now + REMINDER_WINDOW_MINUTES * MIN))));
  for (let i = 0; i < shops.length; i++) {
    if (!(checks[i].results[0] as { due: number } | undefined)?.due) continue;
    try {
      report.texts.push(...(await runTextChecks(env, shops[i].id, now)));
    } catch (e) {
      console.error('cron text check failed', e);
    }
  }
}

async function privacy(db: D1Database, now: number, report: CronReport): Promise<void> {
  const cutoff = iso(now - RETENTION_DAYS * DAY);
  const [phones, names, logs] = await db.batch([
    // §9 retention: closed tickets and bookings (done, left, cancelled, no-show, expired) lose the phone number.
    db.prepare('UPDATE tickets SET phone = NULL WHERE phone IS NOT NULL AND closed_at IS NOT NULL AND closed_at < ?').bind(cutoff),
    // Only the first name is kept ("Jordan Price" typed on the board → "Jordan").
    db.prepare(`UPDATE tickets SET name = substr(name, 1, instr(name, ' ') - 1)
        WHERE instr(name, ' ') > 0 AND closed_at IS NOT NULL AND closed_at < ?`).bind(cutoff),
    // The provider's message id can be used to look the number up at the provider: cleared too.
    db.prepare('UPDATE text_log SET provider_id = NULL WHERE provider_id IS NOT NULL AND created_at < ?').bind(cutoff)
  ]);
  report.phonesCleared += phones.meta.changes ?? 0;
  report.namesTrimmed += names.meta.changes ?? 0;
  report.textLogCleared += logs.meta.changes ?? 0;
}

async function cleanUp(db: D1Database, now: number, report: CronReport): Promise<void> {
  const dayAgo = iso(now - DAY);
  const [codes, screens, limits] = await db.batch([
    db.prepare('DELETE FROM pair_codes WHERE expires_at < ?').bind(dayAgo),
    db.prepare(`DELETE FROM screens WHERE token_hash LIKE 'pending:%' AND paired_at < ?`).bind(dayAgo),
    // Rate-limit windows are at most a day long.
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(iso(now - 2 * DAY))
  ]);
  report.pairCodesDeleted += codes.meta.changes ?? 0;
  report.screensDeleted += screens.meta.changes ?? 0;
  report.rateLimitsDeleted += limits.meta.changes ?? 0;
}
