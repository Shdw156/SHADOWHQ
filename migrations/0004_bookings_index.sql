-- Extra index only. The spec's tickets_booked index is (shop_id, barber_pref, booked_at), which serves one barber's
-- bookings. Lists of every barber's bookings by time (the board's day list, today's bookings) need this one, or
-- they read every ticket the shop has ever had (found by the Phase 7 read-budget test).
CREATE INDEX tickets_booked_day ON tickets(shop_id, booked_at) WHERE booked_at IS NOT NULL;
