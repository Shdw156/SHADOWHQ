-- Extra indexes only (no new columns or tables), so the cron's privacy clean-up reads only the rows it changes.
-- Closed tickets whose name still has more than one word (kept to the first name after 30 days).
CREATE INDEX tickets_closed_name ON tickets(closed_at) WHERE instr(name, ' ') > 0;
-- Text log rows that still hold the provider's message id (cleared after 30 days).
CREATE INDEX text_log_provider ON text_log(created_at) WHERE provider_id IS NOT NULL;
-- End-of-day expiry and the cron's text check look up open tickets by day.
CREATE INDEX tickets_open_day ON tickets(shop_id, day) WHERE status IN ('waiting','near','called','booked','seated');
