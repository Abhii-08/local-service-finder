CREATE TABLE provider_applications (
  id TEXT PRIMARY KEY,
  profile TEXT NOT NULL,
  contact_phone TEXT,
  submitted_at TEXT NOT NULL,
  accepted_at TEXT
);
--> statement-breakpoint
CREATE TRIGGER publish_accepted_provider
AFTER UPDATE OF accepted_at ON provider_applications
WHEN OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL
BEGIN
  INSERT INTO custom_providers (id, profile) VALUES (NEW.id, NEW.profile);
END;
