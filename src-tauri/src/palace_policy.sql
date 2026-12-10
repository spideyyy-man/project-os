CREATE TABLE palace_operating_policy (
    world_id TEXT NOT NULL, employee_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    manager_id TEXT, can_report INTEGER NOT NULL DEFAULT 0 CHECK(can_report IN(0,1)),
    version_budget INTEGER NOT NULL DEFAULT 3 CHECK(version_budget BETWEEN 1 AND 20),
    PRIMARY KEY(world_id,employee_id),
    FOREIGN KEY(world_id,employee_id) REFERENCES palace_employees(world_id,id),
    FOREIGN KEY(world_id,manager_id) REFERENCES palace_employees(world_id,id),
    CHECK(manager_id IS NOT employee_id)
);
CREATE TABLE palace_policy_history (
    world_id TEXT NOT NULL, employee_id TEXT NOT NULL, revision INTEGER NOT NULL,
    manager_id TEXT, can_report INTEGER NOT NULL, version_budget INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id,employee_id,revision)
);
CREATE TRIGGER palace_policy_created AFTER INSERT ON palace_operating_policy BEGIN
    INSERT INTO palace_policy_history(world_id,employee_id,revision,manager_id,can_report,version_budget)
    VALUES(NEW.world_id,NEW.employee_id,NEW.revision,NEW.manager_id,NEW.can_report,NEW.version_budget);
END;
CREATE TRIGGER palace_policy_changed AFTER UPDATE ON palace_operating_policy BEGIN
    INSERT INTO palace_policy_history(world_id,employee_id,revision,manager_id,can_report,version_budget)
    VALUES(NEW.world_id,NEW.employee_id,NEW.revision,NEW.manager_id,NEW.can_report,NEW.version_budget);
END;
INSERT INTO palace_operating_policy(world_id,employee_id) SELECT world_id,id FROM palace_employees;
CREATE TRIGGER palace_employee_policy AFTER INSERT ON palace_employees BEGIN
    INSERT INTO palace_operating_policy(world_id,employee_id) VALUES(NEW.world_id,NEW.id);
END;
ALTER TABLE palace_deliveries ADD COLUMN policy_revision INTEGER;
CREATE TRIGGER palace_pin_delivery_policy AFTER INSERT ON palace_deliveries BEGIN
    UPDATE palace_deliveries SET policy_revision=(SELECT revision FROM palace_operating_policy WHERE world_id=NEW.world_id AND employee_id=NEW.owner)
    WHERE world_id=NEW.world_id AND work_id=NEW.work_id AND version=NEW.version;
END;
CREATE TRIGGER palace_reporting_handoff AFTER UPDATE OF status ON palace_employees WHEN NEW.status='retired' BEGIN
    UPDATE palace_operating_policy SET manager_id=NULL,revision=revision+1 WHERE world_id=NEW.world_id AND manager_id=NEW.id;
    UPDATE palace_operating_policy SET can_report=0,manager_id=NULL,revision=revision+1 WHERE world_id=NEW.world_id AND employee_id=NEW.id;
END;
