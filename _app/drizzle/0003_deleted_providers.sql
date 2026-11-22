CREATE TABLE deleted_providers (provider_id TEXT PRIMARY KEY);
--> statement-breakpoint
CREATE TRIGGER remove_deleted_provider
AFTER INSERT ON deleted_providers
BEGIN
  DELETE FROM custom_providers WHERE id = NEW.provider_id;
  DELETE FROM hidden_providers WHERE provider_id = NEW.provider_id;
END;
