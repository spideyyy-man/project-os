import type { Task, TaskStatus } from "../types";
import { TASK_STATUSES } from "../lib";

interface Props { tasks: Task[]; projectName?: (id: string) => string; onOpen: (t: Task) => void; onMove: (t: Task, s: TaskStatus) => void }

/** Kanban by status. Moving uses an explicit select (keyboard accessible) instead of drag-and-drop. */
export function Board({ tasks, projectName, onOpen, onMove }: Props) {
  return (
    <div className="board">
      {TASK_STATUSES.map(col => {
        const items = tasks.filter(t => t.status === col.value);
        return (
          <section className="board-col" key={col.value} aria-label={col.label}>
            <header><span>{col.label}</span><small>{items.length}</small></header>
            {items.map(t => (
              <div className={`board-card prio-${t.priority}`} key={t.id}>
                <button className="board-title" onClick={() => onOpen(t)}>{t.title}</button>
                {projectName && <small>{projectName(t.projectId)}</small>}
                <div className="board-meta">
                  {t.dueDate && <small>Due {t.dueDate}</small>}
                  {t.dependsOn.length > 0 && <small>{t.dependsOn.length} dep</small>}
                  <select aria-label={`Move ${t.title}`} value={t.status} onChange={e => onMove(t, e.target.value as TaskStatus)}>
                    {TASK_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
              </div>))}
          </section>
        );
      })}
    </div>
  );
}
