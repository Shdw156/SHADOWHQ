-- Extra indexes only (no new columns or tables). See DECISIONS.md.
-- Ticket lookups by phone (one active ticket / one upcoming booking per phone per shop).
CREATE INDEX tickets_phone ON tickets(shop_id, phone) WHERE phone IS NOT NULL;
-- Undo and the join position are read from a ticket's events.
CREATE INDEX events_ticket ON events(ticket_id, created_at);
-- Monthly text allowance counts.
CREATE INDEX text_log_shop ON text_log(shop_id, created_at);
-- Retention cron: closed tickets that still have a phone number.
CREATE INDEX tickets_closed ON tickets(closed_at) WHERE phone IS NOT NULL;
-- Per-shop daily ticket number (display only).
CREATE INDEX tickets_day ON tickets(shop_id, day, display_no);
CREATE INDEX screens_shop ON screens(shop_id);
CREATE INDEX barbers_shop ON barbers(shop_id);
CREATE INDEX services_shop ON services(shop_id);
CREATE INDEX averages_shop ON averages(shop_id);
CREATE INDEX owners_shop ON owners(shop_id);
