# Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stabilize the Project OS Stage 1 scaffold, improve UI/UX consistency with tokens, implement robust form validation, and finalize documentation.

**Architecture:** Maintain existing Tauri 2 / React 19 / Rust architecture. Use design tokens for consistency and standard validation patterns for forms.

**Tech Stack:** Tauri 2, Rust, React, TypeScript, Tailwind 4.

**Spec:** Stage 1 foundation (from project-os prompt).

## Global Constraints

- Tauri 2 must be used for backend and system integration.
- Database must be SQLite.
- Frontend must use React 19 and TypeScript.
- Never modify sibling projects in `D:/spideyy/Software Development/`.
- No hardcoded secrets; use env vars for secrets.

## Review Focus

1. **Invalid Input:** Empty project name or invalid path format; user should receive clear validation error.
2. **Database Concurrency:** Multiple operations on the database; Rust `Mutex<Connection>` usage needs to be robust under load.
3. **Scan Permissions:** Ensure discovery scanner does not leave its configured root directory.
4. **State Persistence:** Data must survive application restart; SQLite WAL mode verification.
5. **UI Responsiveness:** Layout must handle small/large screens and overflow text correctly.

---

### Task 1: UI Polish & Design Tokens

**Files:**
- Modify: `project-os/src/style.css`
- Modify: `project-os/tailwind.config.ts` (if exists)

**Interfaces:**
- Produces: Global CSS variables and Tailwind classes.

- [ ] **Step 1: Define CSS variables for design tokens (colors, spacing, typography) in `style.css`**
- [ ] **Step 2: Apply tokens to existing components (Sidebar, ProjectCard, ProjectDetail)**
- [ ] **Step 3: Commit**

### Task 2: Robust Form Validation

**Files:**
- Modify: `project-os/src/components/ProjectModal.tsx`
- Modify: `project-os/src-tauri/src/main.rs` (update validation)

**Interfaces:**
- Consumes: `ProjectInput` type from `types.ts`.
- Produces: Error feedback in UI, validation in Rust backend.

- [ ] **Step 1: Add client-side validation for required fields in `ProjectModal.tsx`**
- [ ] **Step 2: Add server-side validation in `create_project` and `update_project` (Rust)**
- [ ] **Step 3: Update `ProjectModal.tsx` to display error messages**
- [ ] **Step 4: Commit**

### Task 3: Error Handling & Resilience

**Files:**
- Modify: `project-os/src/api.ts`
- Modify: `project-os/src/App.tsx`

**Interfaces:**
- Consumes: API responses.
- Produces: Consistent error state across the app.

- [ ] **Step 1: Standardize API error handling**
- [ ] **Step 2: Improve `App.tsx` global error display**
- [ ] **Step 3: Commit**

### Task 4: Documentation Finalization

**Files:**
- Create: `project-os/docs/STAGE_1_REPORT.md`
- Modify: `project-os/README.md`

- [ ] **Step 1: Update README.md with project setup info**
- [ ] **Step 2: Create Stage 1 completion report**
- [ ] **Step 3: Commit**
