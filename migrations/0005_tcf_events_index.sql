-- Extra index only (no new columns or tables). See DECISIONS.md, "Pilot numbers and text delivery".
-- TCF admin reads a few rare event types: owners' requests, refused sender names and texts that didn't arrive.
-- Without this, each TCF page load scanned the whole events table once per shop. It's partial, so ordinary events
-- (seat, call, no-show…) aren't indexed and cost nothing extra to write. Queries must repeat this WHERE word for word
-- (TCF_EVENTS in src/api/tcf.ts) or SQLite won't use the index.
CREATE INDEX events_tcf ON events(type, shop_id, created_at)
  WHERE type IN ('request_pro','request_topup','sms_sender_refused','sms_undelivered');
