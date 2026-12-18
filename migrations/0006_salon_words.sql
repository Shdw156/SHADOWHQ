-- Each salon's own words for its team and for where clients sit (DECISIONS.md, "Salon wording").
-- Shops that already exist keep "barber" and "chair", so nothing they see changes.
ALTER TABLE shops ADD COLUMN staff_word TEXT NOT NULL DEFAULT 'barber';
ALTER TABLE shops ADD COLUMN seat_word TEXT NOT NULL DEFAULT 'chair';
