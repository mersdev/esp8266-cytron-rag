CREATE TABLE requests (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  visitor TEXT NOT NULL
);
CREATE INDEX requests_day_visitor ON requests(day, visitor);
