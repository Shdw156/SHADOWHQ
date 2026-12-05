-- Chairline v1 schema — docs/BUILD_SPEC.md §9. Every row belongs to a shop_id.
CREATE TABLE shops (
  id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, short_name TEXT,
  colour TEXT DEFAULT '#C9A96E', mark_url TEXT, review_url TEXT,
  plan TEXT DEFAULT 'starter', text_allowance INTEGER DEFAULT 200, text_topup INTEGER DEFAULT 0,
  hold_minutes INTEGER DEFAULT 10, paused INTEGER DEFAULT 0,
  bookings_on INTEGER DEFAULT 1, first_free_on INTEGER DEFAULT 1,
  book_days_ahead INTEGER DEFAULT 14, book_notice_minutes INTEGER DEFAULT 30, last_booking TEXT, -- "HH:MM" or NULL
  board_pin_hash TEXT, display_key TEXT NOT NULL, timezone TEXT DEFAULT 'Europe/London',
  is_concept INTEGER DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE owners (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE hours (shop_id TEXT NOT NULL, weekday INTEGER NOT NULL, opens TEXT, closes TEXT, PRIMARY KEY (shop_id, weekday));
CREATE TABLE closures (shop_id TEXT NOT NULL, date TEXT NOT NULL, PRIMARY KEY (shop_id, date));
CREATE TABLE barbers (
  id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, chair INTEGER NOT NULL,
  working_days TEXT DEFAULT '1111110', active INTEGER DEFAULT 1, break_until TEXT,
  takes_bookings INTEGER DEFAULT 1, services TEXT -- JSON array of service ids; NULL = all services
);
CREATE TABLE services (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, default_minutes INTEGER NOT NULL, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE averages (shop_id TEXT NOT NULL, barber_id TEXT NOT NULL, service_id TEXT NOT NULL, minutes INTEGER NOT NULL, PRIMARY KEY (barber_id, service_id));
CREATE TABLE tickets (
  id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, token TEXT UNIQUE NOT NULL, shortcode TEXT UNIQUE,
  display_no INTEGER NOT NULL, day TEXT NOT NULL,  -- for bookings: the booked day
  name TEXT NOT NULL, phone TEXT, source TEXT NOT NULL CHECK (source IN ('remote','walkin')),
  service_id TEXT NOT NULL, barber_pref TEXT,  -- barber id, or NULL for First free (bookings always have one)
  status TEXT NOT NULL, late_until TEXT, on_the_way INTEGER DEFAULT 0, sort_override REAL,
  joined_at TEXT NOT NULL, near_sent_at TEXT, called_at TEXT, seated_at TEXT, finished_at TEXT, closed_at TEXT,
  chair_barber_id TEXT,
  booked_at TEXT, booked_end TEXT, arrived_at TEXT, added_by TEXT CHECK (added_by IN ('guest','staff'))
);
CREATE INDEX tickets_open ON tickets(shop_id, status, joined_at);
CREATE INDEX tickets_booked ON tickets(shop_id, barber_pref, booked_at) WHERE booked_at IS NOT NULL;
CREATE TABLE screens (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, paired_at TEXT NOT NULL, last_seen_at TEXT);
CREATE TABLE pair_codes (code TEXT PRIMARY KEY, nonce_hash TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, screen_id TEXT); -- screen_id set when claimed
CREATE TABLE text_log (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, ticket_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('near','reminder')), provider_id TEXT, status TEXT, created_at TEXT NOT NULL);
CREATE TABLE events (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, ticket_id TEXT, type TEXT NOT NULL, data TEXT, created_at TEXT NOT NULL); -- audit + undo
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start TEXT NOT NULL);
