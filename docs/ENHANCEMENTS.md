# CRM enhancements — November 30, 2026

## Integrated features
- **Files / Pictures:** separate sidebar pages and lead-detail tabs. Every upload has a lead, incoming/outgoing direction, uploader, date, size and file type. Images get thumbnails and expanded previews. Files can be searched, filtered, downloaded and deleted by authorized lead editors.
- **Sharing:** private Supabase storage with signed download links expiring after 15 minutes. Anyone possessing a signed link can download during that interval; deleting the file invalidates further access. WhatsApp has a direct share link. Native device sharing supports files when available, or links otherwise, including WeChat when the device offers it as a share target. Native messaging delivery depends on the device and installed apps and was not verified in the headless browser.
- **Progress:** a 0–100% slider in lead details and lists. Writes are audited, record the updater/time, and do not change status, territory or ownership. A new lead begins at 0%.
- **Profiles:** private raster picture uploads (5 MB max), initials fallback, optional gender/phone/job title, picture replacement/removal, and first-approved-login setup. Existing active users were marked complete to avoid unexpected interruption. Developer/Admin can reset a member's setup from member actions. Roles/teams cannot be changed through setup.
- **Map:** manager and employee toggles are independent; scheduled tasks use their accessible lead location. Additional location/task/activity layers start hidden. Leads and territories remain visible. Manager crown, employee initials and square task markers are clustered; member colors and 12-hour expiry remain unchanged. Task marker opens the existing lead detail panel, where its Tasks tab shows the scheduled task.
- **Attendance:** check-in/out, server-generated timestamps, optional location, scoped history and date/employee filters. Dates use organization timezone (default Asia/Dhaka). Optional office geofence is configured under Organization. One active session per member is enforced with a row lock and unique index. Browser coordinates are not proof of physical presence: device location can be spoofed.
- **Notes:** author-only create/read/edit/delete and search. Developer/Admin/Manager have no exception to note privacy.
- **Developer role:** database enum value renamed from owner to developer, and administrative UI labels updated. Lead owner terminology and access strings are unchanged; legacy private helper/function names remain compatible.

## Storage and permissions
Private buckets: `lead-assets` (20 MB) and `profile-pictures` (5 MB). Only JPEG, PNG and WebP pictures are allowed. Files also accept PDF, plain text, CSV and standard Word/Excel types; HTML, SVG and executable uploads are rejected. Metadata is reserved before upload, verified against the stored object and marked ready afterward. Storage checks inherit organization and lead edit/view permissions. Uploaded bytes are not malware-scanned: supported file types are not a guarantee that a document is safe.

New tables: `lead_assets`, `personal_notes`, `attendance_sessions`. New profile fields: gender, job_title, avatar_path, onboarding_completed_at. New lead fields: progress, progress_updated_by, progress_updated_at. New attendance settings: timezone, geofence enable flag, office coordinates, radius.

Authenticated workflow functions intentionally use SECURITY DEFINER, validating active membership and relevant lead/self/admin permissions before writes. The database advisor flags this intentional architecture; disabling these calls would disable the workflows. Earlier warnings, including leaked password protection requiring the user's Supabase setting, remain untouched.

## Verification
- 58 unit tests, including ten new exact-rule tests.
- Existing 81 CRM permission checks and 81 new real-database persistence/privacy checks.
- Signed-in browser flows: incoming upload, multiple pictures, image preview, download readback, copied signed link, persistent slider with reload, lead tabs, attendance check-in/out, private notes create/edit/search, profile picture/fields, first-login setup.
- Real manager/employee/task markers and combined layer toggles; task marker selection; admin note separation.
- 320, 390 and 768 pixel page checks plus phone gallery preview and profile pictures.
- New feature lint passed; repository-wide lint timed out without a result.
- Production compilation is performed by the platform; deployment to Vercel and native messaging app delivery are not verified here.

## Limits
The list/gallery uses accessible leads from the existing bounded map query. Attendance shows the most recent 2,000 accessible sessions. Individual signed URLs expire after 15 minutes; preview/thumbnail links refresh periodically. Signed-in screens remain excluded from search indexing.
