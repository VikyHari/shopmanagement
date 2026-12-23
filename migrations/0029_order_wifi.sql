-- Customer QR orders can be limited to phones on the cafe's own Wi-Fi. A web page cannot read the Wi-Fi name, so the server compares the internet address:
-- staff press "This is the cafe Wi-Fi" and the address their device arrives from is remembered. One row only.
CREATE TABLE order_wifi (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  ssid TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  net4 TEXT NOT NULL DEFAULT '',
  net6 TEXT NOT NULL DEFAULT '',
  registered_at TEXT
) STRICT;
INSERT INTO order_wifi (id) VALUES (1);
