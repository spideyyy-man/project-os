# Project OS — Stage 1 data model

## Core entities

- **Workspace:** application-level container and preferences.
- **Project:** tracked unit of work with status, priority, dates and description.
- **ProjectLocation:** one or more local paths associated with a project.
- **ProjectLink:** external URLs such as GitHub, deployment and documentation.
- **ProjectEvent:** append-only activity records for important project changes.
- **IgnoredCandidate:** a path the user explicitly dismissed from discovery.

## Discovery lifecycle

A scan root is inspected read-only. Project markers produce candidate records in memory. Candidates are not persisted as projects until the user approves them. Ignored paths are stored so they can be hidden in later scans. Duplicate candidates are detected by normalized path and, where available, Git remote URL.

## Future entities

Phases, milestones, tasks, task dependencies, Claude sessions, session-project links, scheduled jobs, job executions, project memory, agent assignments and approval requests will be added through versioned migrations in later stages.

## Progress

Stage 1 does not invent a progress percentage. Progress becomes meaningful after tasks and milestones are implemented in Stage 2.
