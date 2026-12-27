-- Krikbuzz Live - Contract Alignment Migration
-- Converts user roles from USER/ADMIN -> fan/admin (idempotent)

DO $$
BEGIN
    -- Drop old CHECK constraint if present
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE table_name = 'users' AND constraint_type = 'CHECK'
          AND constraint_name = 'users_role_check'
    ) THEN
        ALTER TABLE users DROP CONSTRAINT users_role_check;
    END IF;
END $$;

UPDATE users SET role = 'fan' WHERE role = 'USER';
UPDATE users SET role = 'admin' WHERE role = 'ADMIN';

ALTER TABLE users ALTER COLUMN role SET DEFAULT 'fan';
ALTER TABLE users
    ADD CONSTRAINT users_role_check CHECK (role IN ('fan', 'admin'));
