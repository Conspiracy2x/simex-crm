# SIMEX CRM roadmap

- [x] Database: schema, PostGIS (extensions schema), RLS, permission helpers, workflow RPCs, triggers, audit, notifications
- [x] Hourly reminder job (overdue tasks / upcoming follow-ups) via pg_cron
- [x] Auth: register, login, verify email, forgot/reset password, logout, pending approval screen
- [x] App shell with role-based navigation + notifications bell
- [x] Map dashboard (Leaflet, clusters, layers, filters, search, draw territories, click-to-add lead, side panel)
- [x] Leads list (filters, pagination, CSV import/export, duplicates) + lead details (activities, tasks, history, actions)
- [x] Ownership: assign, transfer, transfer requests + approval, collaborators
- [x] Teams, Territories, Employees (+ detail, location sharing), Tasks
- [x] Reports, Notifications, Profile, Settings, Approvals, Members, Roles, Audit logs, Organization settings
- [x] Docs: README, .env.example, vercel.json, docs/BOOTSTRAP_OWNER.md, docs/DEPLOYMENT.md
- [x] Tests for permission rules + end-to-end check with test accounts

## November 26 review
- [ ] Review and fix mobile map and all section layouts
- [ ] Prevent search indexing throughout the app
- [ ] Review current security warnings (external password setting may require owner action)
- [ ] Confirm SIMEX CRM naming throughout the app and project
