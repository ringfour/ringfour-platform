ALTER TABLE app_runs ADD COLUMN endpoints_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(endpoints_json) AND json_type(endpoints_json) = 'array');
ALTER TABLE app_engine_intents ADD COLUMN lan_address TEXT;
