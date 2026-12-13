CREATE TRIGGER statement_receipt_release AFTER DELETE ON statement_receipt_files
BEGIN
  UPDATE statement_receipt_usage SET bytes_used = bytes_used - length(OLD.contents), file_count = file_count - 1 WHERE id = 1;
END;

DELETE FROM statement_receipt_files
WHERE statement_id IN (SELECT id FROM financial_statements WHERE deleted = 1);
