CREATE TABLE company_areas(
 world_id TEXT NOT NULL,project_id TEXT PRIMARY KEY REFERENCES palace_world_projects(project_id) ON DELETE CASCADE,
 department_id TEXT NOT NULL,mandate TEXT NOT NULL CHECK(length(mandate) BETWEEN 1 AND 1200),skill TEXT NOT NULL CHECK(length(skill)<=100),revision INTEGER NOT NULL,
 FOREIGN KEY(world_id,department_id) REFERENCES palace_departments(world_id,id));
CREATE TRIGGER company_department_owned BEFORE UPDATE OF archived ON palace_departments WHEN NEW.archived=1 AND EXISTS(SELECT 1 FROM company_areas WHERE world_id=NEW.world_id AND department_id=NEW.id) BEGIN SELECT RAISE(ABORT,'Transfer work areas before archiving this department'); END;
