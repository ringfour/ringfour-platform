BEGIN;
CREATE TABLE app_artifact_spool_new (
    artifact_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES app_runs(run_id),
    path TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size >= 0),
    sha256 TEXT NOT NULL,
    content_type TEXT NOT NULL,
    delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0,1)),
    UNIQUE(run_id,path)
);
INSERT INTO app_artifact_spool_new SELECT * FROM app_artifact_spool;
DROP TABLE app_artifact_spool;
ALTER TABLE app_artifact_spool_new RENAME TO app_artifact_spool;
COMMIT;
