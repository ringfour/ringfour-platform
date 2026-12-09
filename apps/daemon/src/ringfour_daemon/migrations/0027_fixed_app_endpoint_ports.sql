ALTER TABLE app_engine_intents
    ADD COLUMN fixed_endpoint_ports INTEGER NOT NULL DEFAULT 0
    CHECK (fixed_endpoint_ports IN (0, 1));
