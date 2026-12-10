CREATE TABLE palace_skill_checks (
 id TEXT PRIMARY KEY, world_id TEXT NOT NULL, employee_id TEXT NOT NULL,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 rubric TEXT NOT NULL CHECK(length(rubric) BETWEEN 1 AND 1200),
 threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 100),
 required INTEGER NOT NULL CHECK(required IN(0,1)),
 withdrawn TEXT NOT NULL DEFAULT '', UNIQUE(world_id,employee_id,id),
 FOREIGN KEY(world_id,employee_id) REFERENCES palace_employees(world_id,id)
);
CREATE UNIQUE INDEX palace_skill_title ON palace_skill_checks(world_id,employee_id,title COLLATE NOCASE) WHERE withdrawn='';
CREATE TABLE palace_skill_attempts (
 id INTEGER PRIMARY KEY, world_id TEXT NOT NULL, employee_id TEXT NOT NULL, skill_id TEXT NOT NULL,
 profile_revision INTEGER NOT NULL, score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
 evidence TEXT NOT NULL CHECK(length(evidence) BETWEEN 1 AND 1600), created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(world_id,employee_id,skill_id) REFERENCES palace_skill_checks(world_id,employee_id,id),
 FOREIGN KEY(world_id,employee_id,profile_revision) REFERENCES palace_employee_revisions(world_id,id,revision)
);
CREATE INDEX palace_skill_latest ON palace_skill_attempts(world_id,employee_id,skill_id,profile_revision,id DESC);
