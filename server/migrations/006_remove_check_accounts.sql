-- Removes the "Live Check" accounts made while checking deploys on the live link, with their chat
-- messages and picks. example.com is reserved, so no real fan can have one of these addresses.
-- On a new database there are none, and this does nothing.
DELETE FROM chat_messages WHERE user_id IN (SELECT id FROM users WHERE email ~ '^livecheck[0-9]*@example\.com$');
DELETE FROM predictions WHERE user_id IN (SELECT id FROM users WHERE email ~ '^livecheck[0-9]*@example\.com$');
DELETE FROM users WHERE email ~ '^livecheck[0-9]*@example\.com$';
