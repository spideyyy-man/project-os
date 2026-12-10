ALTER TABLE palace_worlds ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0);
ALTER TABLE palace_worlds ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
ALTER TABLE palace_worlds ADD COLUMN accent TEXT NOT NULL DEFAULT '#76c5bb';
ALTER TABLE palace_worlds ADD COLUMN profile TEXT NOT NULL DEFAULT '';

CREATE TABLE palace_world_revisions (
    world_id TEXT NOT NULL REFERENCES palace_worlds(id),
    revision INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    archived INTEGER NOT NULL,
    accent TEXT NOT NULL,
    profile TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(world_id, revision)
);
INSERT INTO palace_world_revisions(world_id,revision,name,description,archived,accent,profile,recorded_at)
SELECT id,revision,name,description,archived,accent,profile,created_at FROM palace_worlds;
CREATE TRIGGER palace_record_creation AFTER INSERT ON palace_worlds BEGIN
    INSERT INTO palace_world_revisions(world_id,revision,name,description,archived,accent,profile)
    VALUES(NEW.id,NEW.revision,NEW.name,NEW.description,NEW.archived,NEW.accent,NEW.profile);
END;
CREATE TRIGGER palace_record_revision AFTER UPDATE ON palace_worlds BEGIN
    INSERT INTO palace_world_revisions(world_id,revision,name,description,archived,accent,profile)
    VALUES(NEW.id,NEW.revision,NEW.name,NEW.description,NEW.archived,NEW.accent,NEW.profile);
END;

CREATE TABLE palace_world_projects (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    world_id TEXT NOT NULL REFERENCES palace_worlds(id)
);
CREATE INDEX idx_palace_projects_world ON palace_world_projects(world_id);
