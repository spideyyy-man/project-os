import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, CalendarDays, Check, ChevronRight, CircleDot, Clock3, Code2, Command, ExternalLink, Folder, FolderSearch, Github, LayoutDashboard, Plus, Search, Settings2, Sparkles, Target, X } from "lucide-react";
import { api, desktopAvailable } from "./api";
import type { Candidate, Project, ProjectEvent, ProjectInput, ProjectStatus } from "./types";

type Page = "Overview" | "Projects" | "Discovery";
const emptyInput = (): ProjectInput => ({ name: "", description: "", status: "active", priority: "medium", startDate: null, targetDate: null, path: null, githubUrl: null, liveUrl: null });
const date = (stamp: number) => new Date(stamp * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const initials = (name: string) => name.split(/\s+/).slice(0,2).map(s => s[0]).join("").toUpperCase();

export default function App() {
  const [page, setPage] = useState<Page>("Overview");
  const [projects, setProjects] = useState<Project[]>([]);
  const [stats, setStats] = useState({ total: 0, active: 0, paused: 0, completed: 0, recentlyUpdated: [] as Project[] });
  const [selected, setSelected] = useState<Project | null>(null);
  const [events, setEvents] = useState<ProjectEvent[]>([]);
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    if (!desktopAvailable) { setLoading(false); return; }
    try {
      const [p, s] = await Promise.all([api.listProjects(), api.dashboardStats()]);
      setProjects(p); setStats(s);
      if (selected) setSelected(p.find(x => x.id === selected.id) ?? null);
      setError("");
    } catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);
  useEffect(() => { if (selected && desktopAvailable) api.projectEvents(selected.id).then(setEvents).catch(e => setError(String(e))); }, [selected?.id]);
  const filtered = useMemo(() => projects.filter(p => [p.name,p.description,p.primaryPath ?? ""].join(" ").toLowerCase().includes(query.toLowerCase())), [projects, query]);

  async function save(input: ProjectInput) {
    try {
      if (editProject) await api.updateProject(editProject.id, input); else await api.createProject(input);
      setShowCreate(false); setEditProject(null); setSelected(null); setNotice(editProject ? "Project updated" : "Project created");
      await refresh();
    } catch (e) { setError(String(e)); }
  }

  if (!desktopAvailable) return <div className="offline"><div className="offline-card"><div className="brand-mark"><Command size={22}/></div><h1>Project OS</h1><p>The desktop backend is not connected. Run the Tauri application to access your local project database and folder scanner.</p><code>npm run tauri dev</code><span>Browser preview is intentionally read-only.</span></div></div>;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Command size={19}/></div><div><strong>Project OS</strong><small>PERSONAL WORKSPACE</small></div></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        <button className={page === "Overview" ? "nav-item active" : "nav-item"} onClick={() => {setPage("Overview");setSelected(null);}}><LayoutDashboard size={17}/> Overview</button>
        <button className={page === "Projects" ? "nav-item active" : "nav-item"} onClick={() => {setPage("Projects");setSelected(null);}}><Folder size={17}/> Projects <span className="nav-count">{stats.total}</span></button>
        <button className={page === "Discovery" ? "nav-item active" : "nav-item"} onClick={() => {setPage("Discovery");setSelected(null);}}><FolderSearch size={17}/> Discovery</button>
      </nav>
      <div className="sidebar-bottom"><div className="storage-card"><div className="storage-icon"><Sparkles size={16}/></div><strong>Your workspace</strong><p>Local-first. Your project data stays on this computer.</p><span className="local-status"><i/> LOCAL DATABASE</span></div><div className="user-row"><div className="avatar">H</div><div><strong>Personal workspace</strong><small>Local user</small></div><Settings2 size={16}/></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="breadcrumb"><span>Workspace</span><ChevronRight size={14}/><strong>{selected?.name ?? page}</strong></div><div className="top-actions"><span className="live-label"><i/> LOCAL</span><button className="primary-btn small" onClick={() => {setEditProject(null);setShowCreate(true);}}><Plus size={16}/> New project</button></div></header>
      {error && <div className="error-banner">{error}<button onClick={() => setError("")}><X size={14}/></button></div>}
      {notice && <div className="notice-banner">{notice}<button onClick={() => setNotice("")}><X size={14}/></button></div>}
      {selected ? <ProjectDetail project={selected} events={events} onBack={() => setSelected(null)} onEdit={() => {setEditProject(selected);setShowCreate(true);}}/> :
        page === "Overview" ? <Overview stats={stats} projects={projects} onOpen={setSelected} onNew={() => setShowCreate(true)} onBrowse={() => setPage("Projects")}/> :
        page === "Projects" ? <Projects projects={filtered} query={query} setQuery={setQuery} onOpen={setSelected} onNew={() => setShowCreate(true)}/> :
        <Discovery onAdded={async () => {await refresh();setPage("Projects");}} onError={setError}/>}
    </main>
    {showCreate && <ProjectModal initial={editProject} onClose={() => {setShowCreate(false);setEditProject(null);}} onSave={save}/>}
    {loading && <div className="loading"><span/> Loading workspace…</div>}
  </div>;
}

function Overview({stats,projects,onOpen,onNew,onBrowse}:{stats:{total:number;active:number;paused:number;completed:number;recentlyUpdated:Project[]};projects:Project[];onOpen:(p:Project)=>void;onNew:()=>void;onBrowse:()=>void}) {
  const active = projects.filter(p=>p.status==="active").slice(0,4);
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">MONDAY, YOUR WORKSPACE</div><h1>Good work starts with <em>clarity.</em></h1><p>Your projects, plans and progress — in one place.</p></div><button className="primary-btn" onClick={onNew}><Plus size={17}/> Create project</button></div>
    <div className="stats-grid">
      <Stat icon={<Folder size={17}/>} label="Total projects" value={stats.total} note="In your workspace" color="violet"/>
      <Stat icon={<CircleDot size={17}/>} label="Active" value={stats.active} note="Currently in motion" color="green"/>
      <Stat icon={<Clock3 size={17}/>} label="Paused" value={stats.paused} note="Waiting to resume" color="amber"/>
      <Stat icon={<Check size={17}/>} label="Completed" value={stats.completed} note="Finished projects" color="blue"/>
    </div>
    <div className="section-row"><div><h2>Active projects</h2><p>The work currently moving forward.</p></div><button className="text-btn" onClick={onBrowse}>View all projects <ArrowUpRight size={15}/></button></div>
    {active.length ? <div className="project-grid">{active.map(p=><ProjectCard key={p.id} project={p} onClick={()=>onOpen(p)}/>)}</div> :
      <div className="empty-state"><div className="empty-icon"><Target size={23}/></div><h3>Your next project starts here</h3><p>Create a project manually or discover existing folders from your development workspace.</p><div className="empty-actions"><button className="primary-btn" onClick={onNew}><Plus size={16}/> Create project</button><button className="secondary-btn" onClick={onBrowse}>Browse projects</button></div></div>}
    <div className="bottom-grid"><div className="panel"><div className="panel-heading"><div><h3>Recently updated</h3><p>Your latest project activity</p></div><Activity size={17}/></div>
      {stats.recentlyUpdated.length ? stats.recentlyUpdated.slice(0,5).map(p=><button className="recent-row" key={p.id} onClick={()=>onOpen(p)}><div className="mini-avatar">{initials(p.name)}</div><div className="recent-info"><strong>{p.name}</strong><small>{p.primaryPath ?? "No local folder linked"}</small></div><span className="recent-date">{date(p.updatedAt)}</span><ChevronRight size={15}/></button>) : <div className="panel-empty">Project activity will appear here.</div>}
    </div><div className="panel focus-panel"><div className="panel-heading"><div><h3>Workspace focus</h3><p>A clear view of your portfolio</p></div><Target size={17}/></div><div className="focus-number">{stats.active}<span> active projects</span></div><div className="focus-bar"><i style={{width: stats.total ? `${stats.active/stats.total*100}%` : "0%"}}/></div><div className="focus-foot"><span>{stats.completed} completed</span><span>{stats.total} total</span></div><div className="focus-note"><Sparkles size={15}/> Planning and task progress arrive in Stage 2.</div></div></div>
  </div>;
}
function Stat({icon,label,value,note,color}:{icon:React.ReactNode;label:string;value:number;note:string;color:string}) {return <div className="stat-card"><div className={`stat-icon ${color}`}>{icon}</div><span>{label}</span><strong>{value.toString().padStart(2,"0")}</strong><small>{note}</small></div>}
function ProjectCard({project:p,onClick}:{project:Project;onClick:()=>void}) {return <button className="project-card" onClick={onClick}><div className="card-top"><div className="project-avatar">{initials(p.name)}</div><span className={`status-pill ${p.status}`}>{p.status}</span></div><h3>{p.name}</h3><p>{p.description || "No description added yet."}</p><div className="card-meta"><span><Folder size={13}/>{p.primaryPath ? p.primaryPath.split(/[\\/]/).slice(-2).join("/") : "No folder linked"}</span><ChevronRight size={15}/></div></button>}
function Projects({projects,query,setQuery,onOpen,onNew}:{projects:Project[];query:string;setQuery:(v:string)=>void;onOpen:(p:Project)=>void;onNew:()=>void}) {return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">YOUR WORKSPACE</div><h1>Projects</h1><p>Everything you're building, organized and easy to resume.</p></div><button className="primary-btn" onClick={onNew}><Plus size={17}/> New project</button></div><div className="toolbar"><div className="search-box"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search projects, descriptions or folders…"/></div><span className="result-count">{projects.length} projects</span></div>{projects.length ? <div className="project-grid">{projects.map(p=><ProjectCard key={p.id} project={p} onClick={()=>onOpen(p)}/>)}</div> : <div className="empty-state compact"><Folder size={24}/><h3>No matching projects</h3><p>Create a project or change your search.</p></div>}</div>}
function Discovery({onAdded,onError}:{onAdded:()=>void;onError:(s:string)=>void}) {const [root,setRoot]=useState("D:/spideyy/");const [candidates,setCandidates]=useState<Candidate[]>([]);const [scanning,setScanning]=useState(false);const [busy,setBusy]=useState("");const [scanned,setScanned]=useState(false);
  async function scan(){setScanning(true);setCandidates([]);try{setCandidates(await api.scanProjects(root));setScanned(true);}catch(e){onError(String(e));}finally{setScanning(false);}}
  async function add(c:Candidate){setBusy(c.path);try{await api.addDiscoveredProject(c);setCandidates(old=>old.map(x=>x.path===c.path?{...x,alreadyTracked:true}:x));}catch(e){onError(String(e));}finally{setBusy("");}}
  async function ignore(c:Candidate){setBusy(c.path);try{await api.ignoreCandidate(c.path);setCandidates(old=>old.map(x=>x.path===c.path?{...x,ignored:true}:x));}catch(e){onError(String(e));}finally{setBusy("");}}
  const visible=candidates.filter(c=>!c.ignored);
  return <div className="page-wrap"><div className="page-heading"><div><div className="eyebrow">AUTOMATIC + MANUAL</div><h1>Project discovery</h1><p>Find existing development folders. Nothing is added until you approve it.</p></div><div className="discovery-badge"><FolderSearch size={16}/> Read-only scan</div></div><div className="scan-panel"><div className="scan-title"><div className="scan-icon"><FolderSearch size={20}/></div><div><h3>Scan a development folder</h3><p>Project OS looks for Git repositories and common project manifests.</p></div></div><div className="scan-controls"><div className="path-input"><Folder size={16}/><input value={root} onChange={e=>setRoot(e.target.value)} onKeyDown={e=>e.key==="Enter"&&scan()} placeholder="D:/your/development/folder"/></div><button className="primary-btn" disabled={scanning||!root.trim()} onClick={scan}>{scanning?<><span className="spinner"/> Scanning</>:<><Search size={16}/> Scan folders</>}</button></div><div className="scan-safety"><Check size={14}/> Read-only · Skips dependencies and build folders · Max depth 5 · Approve each project manually</div></div>
    {scanned && <div className="section-row discovery-results"><div><h2>Discovered folders</h2><p>{visible.length} candidates found · {visible.filter(c=>c.alreadyTracked).length} already tracked</p></div><span className="result-count">SCAN COMPLETE</span></div>}
    {scanned && (visible.length ? <div className="candidate-list">{visible.map(c=><div className="candidate" key={c.path}><div className="candidate-icon"><Code2 size={18}/></div><div className="candidate-main"><strong>{c.name}</strong><small>{c.path}</small><div className="marker-row"><span>{c.language}</span>{c.markers.slice(0,4).map(m=><code key={m}>{m}</code>)}</div>{c.gitRemote&&<small className="remote"><Github size={12}/>{c.gitRemote}</small>}</div><div className="candidate-actions">{c.alreadyTracked?<span className="tracked"><Check size={14}/> Tracked</span>:<><button className="secondary-btn tiny" disabled={busy===c.path} onClick={()=>ignore(c)}>Ignore</button><button className="primary-btn tiny" disabled={busy===c.path} onClick={()=>add(c)}>{busy===c.path?"Adding…":<><Plus size={14}/> Add project</>}</button></>}</div></div>)}</div>:<div className="empty-state compact"><Check size={22}/><h3>No new projects found</h3><p>Try a parent folder or add a project manually.</p></div>)}
  </div>;
}
function ProjectDetail({project:p,events,onBack,onEdit}:{project:Project;events:ProjectEvent[];onBack:()=>void;onEdit:()=>void}) {return <div className="page-wrap"><button className="back-btn" onClick={onBack}>← All projects</button><div className="detail-heading"><div><div className="eyebrow">PROJECT WORKSPACE</div><h1>{p.name}</h1><p>{p.description || "No project description yet."}</p></div><div className="detail-actions"><span className={`status-pill ${p.status}`}>{p.status}</span><button className="secondary-btn" onClick={onEdit}>Edit project</button></div></div><div className="detail-grid"><div className="panel detail-main"><div className="panel-heading"><div><h3>Project overview</h3><p>Identity, location and connected resources</p></div><Folder size={17}/></div><div className="detail-fields"><Field label="LOCAL LOCATION" value={p.primaryPath}/><Field label="PRIORITY" value={p.priority}/><Field label="START DATE" value={p.startDate}/><Field label="TARGET DATE" value={p.targetDate}/><Field label="CREATED" value={date(p.createdAt)}/><Field label="LAST UPDATED" value={date(p.updatedAt)}/></div><div className="link-list">{p.githubUrl&&<a href={p.githubUrl} target="_blank" rel="noreferrer"><Github size={15}/> GitHub repository <ExternalLink size={13}/></a>}{p.liveUrl&&<a href={p.liveUrl} target="_blank" rel="noreferrer"><ExternalLink size={15}/> Live deployment <ExternalLink size={13}/></a>}</div></div><div className="panel"><div className="panel-heading"><div><h3>Activity timeline</h3><p>Recorded project changes</p></div><Activity size={17}/></div>{events.length?events.map(e=><div className="event-row" key={e.id}><i/><div><strong>{e.message}</strong><small>{e.eventType} · {date(e.createdAt)}</small></div></div>):<div className="panel-empty">Project events will appear here.</div>}</div></div><div className="stage-note"><Sparkles size={16}/><div><strong>Project planning is next.</strong><p>Phases, milestones, tasks, scheduling and Claude session continuity are planned for Stage 2 and beyond.</p></div></div></div>}
function Field({label,value}:{label:string;value:string|null}){return <div className="field"><small>{label}</small><strong>{value||"Not set"}</strong></div>}
function ProjectModal({initial,onClose,onSave}:{initial:Project|null;onClose:()=>void;onSave:(input:ProjectInput)=>void}) {const [form,setForm]=useState<ProjectInput>(initial?{name:initial.name,description:initial.description,status:initial.status,priority:initial.priority,startDate:initial.startDate,targetDate:initial.targetDate,path:initial.primaryPath,githubUrl:initial.githubUrl,liveUrl:initial.liveUrl}:emptyInput());const set=(key:keyof ProjectInput,value:string)=>setForm(f=>({...f,[key]:value||null}));return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><form className="modal" onSubmit={e=>{e.preventDefault();onSave(form);}}><div className="modal-head"><div><div className="eyebrow">{initial?"EDIT PROJECT":"NEW PROJECT"}</div><h2>{initial?"Update project":"Create a project"}</h2></div><button type="button" className="icon-btn" onClick={onClose}><X size={18}/></button></div><label>Project name<input required autoFocus value={form.name} onChange={e=>set("name",e.target.value)}/></label><label>Description<textarea rows={3} value={form.description} onChange={e=>set("description",e.target.value)} placeholder="What are you building?"/></label><label>Local folder path<input value={form.path??""} onChange={e=>set("path",e.target.value)} placeholder="D:/spideyy/projects/my-project"/></label><div className="form-row"><label>Status<select value={form.status} onChange={e=>set("status",e.target.value)}><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option><option value="archived">Archived</option></select></label><label>Priority<select value={form.priority} onChange={e=>set("priority",e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></label></div><div className="form-row"><label>Start date<input type="date" value={form.startDate??""} onChange={e=>set("startDate",e.target.value)}/></label><label>Target date<input type="date" value={form.targetDate??""} onChange={e=>set("targetDate",e.target.value)}/></label></div><label>GitHub URL<input value={form.githubUrl??""} onChange={e=>set("githubUrl",e.target.value)} placeholder="https://github.com/…"/></label><label>Live URL<input value={form.liveUrl??""} onChange={e=>set("liveUrl",e.target.value)} placeholder="https://…"/></label><div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>Cancel</button><button type="submit" className="primary-btn"><Check size={16}/>{initial?"Save changes":"Create project"}</button></div></form></div>}
