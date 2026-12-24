# Daily Tasks on the CRM map

The Daily Tasks card stays visible below Sales on wide maps. On phones and short touch viewports a tasks icon shows the completion percentage and opens a bottom sheet. The search and left controls have their own layout, and Sales and Daily Tasks determine only the right controls’ position. Map filters and layer preferences do not affect the task board.

## Counting and history

- Today counts each non-cancelled task once by its due date in Asia/Dhaka. A task is complete only in the completed status. The card rounds completed ÷ total × 100 to a whole percent.
- Yesterday evaluates the last recorded status, due date, and assignee before Dhaka midnight. Late completions, reopens, and reschedules do not rewrite the saved state from the previous day. Deleted tasks are excluded, and current permissions continue to govern historical visibility.
- Before history is available for the selected date, Yesterday uses the current due date, task creation date, and existing completion timestamp. The details display an estimate notice. The database cannot reconstruct pre-migration reopens, reschedules, or reassignments.
- Overdue contains unfinished tasks due before today. The detail panel shows those tasks separately from daily totals.
- Tasks currently have one assignee. Employee rows group existing assignments, and the overall total counts distinct tasks before grouping.

## Release

Apply `20261223111500_daily_task_progress.sql` after the existing CRM migrations, including the company category migration that publishes the task refresh signal. Apply before enabling the new application bundle. The migration records one initial state per existing task. It leaves task records and reminders intact and introduces no scheduled jobs. Use the approved migration process and choose a low-write window if the organization has a large task table, since installing the trigger and seeding history occur together.

The board uses one scoped RPC and the existing authenticated organization subscription. An employee sees tasks assigned to them. A manager can choose managed-team tasks and a Developer or Admin can choose organization tasks. Old assignments alone do not extend authorization. Task creation and edits use the existing editor and task policies. Only the scope is saved in the signed-in user's map preferences.

For release verification, use approved fixtures for employee, manager, and Developer accounts. Confirm that each scope sees its authorized tasks, that creating or reopening a task updates two sessions, and that the desktop card stays under Sales during zoom, pan, filtering, navigation, and refresh. Test the phone sheet and Dhaka midnight before relying on Yesterday for reporting.
