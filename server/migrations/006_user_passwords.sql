-- NULL means no password has been set, so the user cannot sign in yet.
-- Set one with: npm run set-password -- <email>
ALTER TABLE users ADD COLUMN password_hash TEXT;
