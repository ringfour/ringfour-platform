CREATE TABLE app_storage_outbox (
    sequence INTEGER PRIMARY KEY CHECK (sequence BETWEEN 1 AND 9007199254740991),
    report_id TEXT NOT NULL UNIQUE,
    deployment_namespace TEXT NOT NULL,
    body_json TEXT NOT NULL CHECK (json_valid(body_json) AND length(CAST(body_json AS BLOB)) <= 65536),
    created_at TEXT NOT NULL,
    acknowledged_at TEXT
);

CREATE TRIGGER trg_app_storage_namespace
BEFORE INSERT ON app_storage_outbox
WHEN NEW.deployment_namespace IS NOT (SELECT deployment_namespace FROM device_deployment_namespace WHERE singleton_id = 1)
BEGIN
    SELECT RAISE(ABORT, 'app_storage_namespace_mismatch');
END;

CREATE TRIGGER trg_app_storage_outbox_immutable
BEFORE UPDATE ON app_storage_outbox
WHEN NEW.sequence != OLD.sequence OR NEW.report_id != OLD.report_id OR
     NEW.deployment_namespace != OLD.deployment_namespace OR NEW.body_json != OLD.body_json OR
     NEW.created_at != OLD.created_at OR
     (OLD.acknowledged_at IS NOT NULL AND NEW.acknowledged_at IS NOT OLD.acknowledged_at)
BEGIN
    SELECT RAISE(ABORT, 'app_storage_outbox_immutable');
END;
