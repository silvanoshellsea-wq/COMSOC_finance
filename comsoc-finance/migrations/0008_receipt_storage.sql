CREATE TABLE statement_receipt_files (
  object_key TEXT PRIMARY KEY NOT NULL,
  statement_id TEXT NOT NULL,
  contents BLOB NOT NULL CHECK (length(contents) BETWEEN 1 AND 1000000)
) STRICT;

CREATE TABLE statement_receipt_usage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bytes_used INTEGER NOT NULL CHECK (bytes_used >= 0),
  file_count INTEGER NOT NULL CHECK (file_count >= 0)
) STRICT;
INSERT INTO statement_receipt_usage VALUES (1, 0, 0);

CREATE TRIGGER statement_receipt_quota BEFORE INSERT ON statement_receipt_files
BEGIN
  SELECT CASE WHEN (SELECT bytes_used FROM statement_receipt_usage WHERE id = 1) + length(NEW.contents) > 200000000
    THEN RAISE(ABORT, 'Receipt storage quota reached') END;
  UPDATE statement_receipt_usage SET bytes_used = bytes_used + length(NEW.contents), file_count = file_count + 1 WHERE id = 1;
END;
