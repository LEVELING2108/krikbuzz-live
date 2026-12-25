-- Removes 8 chat messages sent on 25 Dec only to test the limit of 5 per 10 seconds on the live
-- link. Each is matched by id, sender and text, so on any other database this does nothing.
DELETE FROM chat_messages m
USING (VALUES (13, 'Also'), (14, 'Done'), (15, 'Aspen'), (16, 'Hdehs'),
              (17, 'Sgsudg'), (18, 'Shshd'), (19, 'Sgdvs'), (20, 'Susvecs')) AS sent (id, text)
WHERE m.id = sent.id AND m.text = sent.text AND m.user_id = 98 AND m.match_id = 'demo';
