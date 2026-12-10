ALTER TABLE palace_operating_policy ADD COLUMN model TEXT NOT NULL DEFAULT '';
ALTER TABLE palace_deliveries ADD COLUMN adapter TEXT NOT NULL DEFAULT 'project-snapshot';
ALTER TABLE palace_deliveries ADD COLUMN model TEXT NOT NULL DEFAULT '';
CREATE TABLE palace_model_history (
    world_id TEXT NOT NULL, employee_id TEXT NOT NULL, revision INTEGER NOT NULL,
    model TEXT NOT NULL, PRIMARY KEY(world_id,employee_id,revision),
    FOREIGN KEY(world_id,employee_id,revision) REFERENCES palace_policy_history(world_id,employee_id,revision)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER palace_model_change AFTER UPDATE ON palace_operating_policy BEGIN
    INSERT INTO palace_model_history VALUES(NEW.world_id,NEW.employee_id,NEW.revision,NEW.model);
END;
CREATE TABLE palace_local_runs (
    id TEXT PRIMARY KEY, world_id TEXT NOT NULL, work_id TEXT NOT NULL, model TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('running','failed','completed','interrupted')),
    reason TEXT NOT NULL DEFAULT '', started INTEGER NOT NULL DEFAULT(unixepoch()), finished INTEGER,
    FOREIGN KEY(world_id,work_id) REFERENCES palace_work(world_id,id)
);
CREATE UNIQUE INDEX palace_local_run_one ON palace_local_runs(world_id,work_id) WHERE state='running';
