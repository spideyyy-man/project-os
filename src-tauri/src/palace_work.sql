CREATE TABLE palace_work (
    world_id TEXT NOT NULL REFERENCES palace_worlds(id),
    id TEXT NOT NULL,
    task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    criteria TEXT NOT NULL,
    owner TEXT NOT NULL,
    contributor TEXT,
    original_request TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','held','review','accepted','cancelled')),
    revision INTEGER NOT NULL DEFAULT 1,
    reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(world_id,id),
    FOREIGN KEY(world_id,owner) REFERENCES palace_employees(world_id,id),
    FOREIGN KEY(world_id,contributor) REFERENCES palace_employees(world_id,id),
    CHECK(owner IS NOT contributor)
);
CREATE INDEX palace_work_owner ON palace_work(world_id,owner,state);
CREATE INDEX palace_work_contributor ON palace_work(world_id,contributor,state);
CREATE INDEX palace_work_project ON palace_work(world_id,project_id,state);

CREATE TABLE palace_deliveries (
    world_id TEXT NOT NULL, work_id TEXT NOT NULL, version INTEGER NOT NULL,
    content TEXT NOT NULL, owner TEXT NOT NULL, profile_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id,work_id,version),
    FOREIGN KEY(world_id,work_id) REFERENCES palace_work(world_id,id),
    FOREIGN KEY(world_id,owner,profile_revision) REFERENCES palace_employee_revisions(world_id,id,revision)
);
CREATE TABLE palace_work_events (
    world_id TEXT NOT NULL, work_id TEXT NOT NULL, revision INTEGER NOT NULL,
    state TEXT NOT NULL, reason TEXT NOT NULL, owner TEXT NOT NULL, contributor TEXT,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id,work_id,revision),
    FOREIGN KEY(world_id,work_id) REFERENCES palace_work(world_id,id)
);
CREATE TRIGGER palace_work_created AFTER INSERT ON palace_work BEGIN
    INSERT INTO palace_work_events(world_id,work_id,revision,state,reason,owner,contributor)
    VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.state,'Delegated by Director',NEW.owner,NEW.contributor);
END;
CREATE TRIGGER palace_work_changed AFTER UPDATE OF revision ON palace_work BEGIN
    INSERT INTO palace_work_events(world_id,work_id,revision,state,reason,owner,contributor)
    VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.state,NEW.reason,NEW.owner,NEW.contributor);
END;
CREATE TRIGGER palace_hold_on_offboarding AFTER UPDATE OF status ON palace_employees
WHEN NEW.status IN ('suspended','retired') BEGIN
    UPDATE palace_work SET state='held',revision=revision+1,reason='Employee unavailable. Review the assignment.'
    WHERE world_id=NEW.world_id AND (owner=NEW.id OR contributor=NEW.id) AND state IN ('ready','review');
END;
CREATE TRIGGER palace_hold_on_unlink AFTER DELETE ON palace_world_projects BEGIN
    UPDATE palace_work SET state='held',revision=revision+1,reason='Project removed from world.'
    WHERE world_id=OLD.world_id AND project_id=OLD.project_id AND state IN ('ready','review');
END;
CREATE TRIGGER palace_cancel_deleted_task AFTER UPDATE OF task_id ON palace_work
WHEN NEW.task_id IS NULL AND NEW.state NOT IN ('accepted','cancelled') BEGIN
    UPDATE palace_work SET state='cancelled',revision=revision+1,reason='Host task removed.'
    WHERE world_id=NEW.world_id AND id=NEW.id;
END;
CREATE TRIGGER palace_host_task_closed AFTER UPDATE OF status ON tasks
WHEN NEW.status IN ('completed','cancelled') BEGIN
    UPDATE palace_work SET state='cancelled',revision=revision+1,reason='Task closed in Project OS.'
    WHERE task_id=NEW.id AND state IN ('ready','review','held');
END;
CREATE TRIGGER palace_capacity_floor BEFORE UPDATE OF capacity,department_id ON palace_employees
WHEN (NEW.capacity<OLD.capacity OR NEW.department_id<>OLD.department_id)
AND (SELECT COUNT(*) FROM palace_work WHERE world_id=NEW.world_id AND (owner=NEW.id OR contributor=NEW.id)
    AND state IN ('ready','review')) > CASE WHEN NEW.department_id<>OLD.department_id THEN 0 ELSE NEW.capacity END
BEGIN SELECT RAISE(ABORT,'Reassign open work before reducing capacity or transferring this employee.'); END;
