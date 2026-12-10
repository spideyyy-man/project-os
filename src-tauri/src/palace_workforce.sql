CREATE TABLE palace_departments (
    world_id TEXT NOT NULL REFERENCES palace_worlds(id),
    id TEXT NOT NULL,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
    PRIMARY KEY(world_id,id)
);
CREATE UNIQUE INDEX palace_live_department_name
    ON palace_departments(world_id,name COLLATE NOCASE) WHERE archived=0;

CREATE TABLE palace_department_revisions (
    world_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
    name TEXT NOT NULL, archived INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id,id,revision),
    FOREIGN KEY(world_id,id) REFERENCES palace_departments(world_id,id)
);
CREATE TRIGGER palace_department_created AFTER INSERT ON palace_departments BEGIN
    INSERT INTO palace_department_revisions(world_id,id,revision,name,archived)
        VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.name,NEW.archived);
END;
CREATE TRIGGER palace_department_configured AFTER UPDATE ON palace_departments BEGIN
    INSERT INTO palace_department_revisions(world_id,id,revision,name,archived)
        VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.name,NEW.archived);
END;

CREATE TABLE palace_employees (
    world_id TEXT NOT NULL REFERENCES palace_worlds(id),
    id TEXT NOT NULL,
    department_id TEXT NOT NULL,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
    role TEXT NOT NULL CHECK(length(trim(role)) BETWEEN 1 AND 100),
    mission TEXT NOT NULL CHECK(length(mission)<=2000),
    instructions TEXT NOT NULL CHECK(length(instructions)<=8000),
    capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 32),
    status TEXT NOT NULL DEFAULT 'probation' CHECK(status IN ('probation','active','suspended','retired')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
    reason TEXT NOT NULL,
    PRIMARY KEY(world_id,id),
    FOREIGN KEY(world_id,department_id) REFERENCES palace_departments(world_id,id)
);
CREATE INDEX palace_employees_by_department ON palace_employees(world_id,department_id,status);

CREATE TABLE palace_employee_revisions (
    world_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
    department_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
    mission TEXT NOT NULL, instructions TEXT NOT NULL, capacity INTEGER NOT NULL,
    status TEXT NOT NULL, reason TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id,id,revision),
    FOREIGN KEY(world_id,id) REFERENCES palace_employees(world_id,id),
    FOREIGN KEY(world_id,department_id) REFERENCES palace_departments(world_id,id)
);
CREATE TRIGGER palace_employee_hired AFTER INSERT ON palace_employees BEGIN
    INSERT INTO palace_employee_revisions(world_id,id,revision,department_id,name,role,mission,instructions,capacity,status,reason)
        VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.department_id,NEW.name,NEW.role,NEW.mission,NEW.instructions,NEW.capacity,NEW.status,NEW.reason);
END;
CREATE TRIGGER palace_employee_changed AFTER UPDATE ON palace_employees BEGIN
    INSERT INTO palace_employee_revisions(world_id,id,revision,department_id,name,role,mission,instructions,capacity,status,reason)
        VALUES(NEW.world_id,NEW.id,NEW.revision,NEW.department_id,NEW.name,NEW.role,NEW.mission,NEW.instructions,NEW.capacity,NEW.status,NEW.reason);
END;
