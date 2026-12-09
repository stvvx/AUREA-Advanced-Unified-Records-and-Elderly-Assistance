# AUREA backend

## Private birth certificate storage

Keep `SUPABASE_STORAGE_BUCKET=avatars` public for profile photos. Set
`SUPABASE_DOCUMENTS_BUCKET=senior-documents` for birth certificates, and create
that bucket as private in Supabase. The Flask service uses its service-role key
to upload and creates 15-minute signed links only for the signed-in user's own
profile. Do not add `anon` or `authenticated` Storage policies for this bucket.

For an existing project, run this in the Supabase SQL editor:

```sql
INSERT INTO storage.buckets (id, name, public)
VALUES ('senior-documents', 'senior-documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;
```

Then set `SUPABASE_DOCUMENTS_BUCKET=senior-documents` in the backend deployment
environment and restart the API. Migrate certificates that were previously
stored in the public `avatars` bucket from PowerShell in the repository root:

```powershell
python .\backend\scripts\migrate_public_birth_certificates.py
python .\backend\scripts\migrate_public_birth_certificates.py --apply
```

The first command lists the matching records without changing anything. The
`--apply` command copies each supported file to the private bucket, verifies the
copy, updates its `users.birth_certificate` value to a storage path, and then
deletes the old public object. Leave `--keep-public-copy` off to remove the
exposure. Keep the bucket public setting unchanged for avatars.

## Email notifications

Configure the SMTP relay in `backend/.env` using a sender verified by your provider.

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURITY=starttls
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM=AUREA <notifications@example.com>
```

Optional phone notification providers:

```dotenv
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_FROM_NUMBER=
```

Residents can also store an Expo push token and enable SMS/push through
`notification_preferences`; email remains enabled by default.

Use `SMTP_SECURITY=ssl` and port 465 for implicit TLS. Restart Flask after
configuring SMTP. Email delivery uses the existing accounts and needs zero
database migrations or separate processes.

Flask sends branded Taglish emails to the registered address after successful
sign-ups, sign-ins, profile edits, and service or community transactions handled
by the API. Keep `assets/email/` with the backend deployment because the logos
are embedded in each email. Onboarding messages and applicable service notices
include a submission checklist. SMTP failures are logged and the original
action stays saved. Delivery is attempted once.

## Emergency report alerts

Run `migrations/049_emergency_staff_referrals_and_alerts.sql` in the Supabase SQL
editor after the existing migrations. New reports create in-app red alerts for
OSCA admins and medical/health-center staff; Expo push alerts are sent when a
recipient has push notifications enabled. Staff can update the case status and
record a referral destination from the Emergency Reports queue. Residents can
submit an emergency type, incident location, contact number, and optional
details; GPS coordinates are included only after location permission is granted.
Up to five photos or voice notes are stored in the private
`SUPABASE_DOCUMENTS_BUCKET` and shared with staff using short-lived signed links.
Ensure that bucket exists before enabling attachments. The resident Emergency
screen also offers a confirmed handoff to the phone's 911 dialer.

## Local setup

Install Python 3.12 or newer with PATH enabled. From PowerShell in `backend`, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Use this command after pulling changes too. It creates a local `.venv`, preserves
a broken environment as `.venv-backup-*`, and installs `requirements.txt` whenever
it changes. No activation is required. Add `-SetupOnly` to prepare dependencies
without starting the server. Keep credentials in `backend/.env`.

Each teammate must create their own environment. Never commit `.venv`, backups,
or installed packages: virtual environments contain absolute paths to the PC
that created them. Share dependency changes through `requirements.txt` instead.

This migration removes the previously committed environment from Git. After
pulling it, run the command above to rebuild locally. Commit and push the staged
environment removals together with the script and documentation so the whole
team receives the fix.

## Render deployment

For the Render Web Service, set the root directory to `backend`, the build
command to `pip install -r requirements.txt`, and the start command to
`gunicorn app:app`. Add required environment variables in Render's Environment
settings; never commit or upload `backend/.env`. Check the deployed service at
`/api/health`.

Before deploying announcement replacement, run
`migrations/025_replace_announcement.sql` in the Supabase SQL editor. Publishing
a new announcement then deletes all previous announcements in the same
transaction. Existing announcements stay in place until the next successful
publication. If the new insert fails, the previous announcement is preserved.
For databases that already applied the original migration 025, run
`migrations/037_fix_announcement_replacement_delete.sql` to update the function
so its delete satisfies Supabase's safe-update requirement.

## Profile delivery address

Run `migrations/048_add_user_address_pin.sql` in the Supabase SQL editor to add
the address specification field. Seniors enter a text address and optional
landmark details; the OSCA mobile delivery map searches the address to preview a
route and displays the specification to staff as a note only. Existing coordinate
columns from the earlier pin-map design are not used by the current profile or
delivery workflow. Address lookup and routing use OpenStreetMap's public
Nominatim and OSRM services.

The population dashboard reads `/api/population/pateros`. The backend checks the
official PSA Pateros PSGC page at most daily and validates that barangay counts
sum to the municipal total before accepting a release. It saves successful
results under `.cache/` and retains the verified bundled snapshot if PSA blocks
requests or changes its page format. Failed checks retry after one hour. The UI
shows the census year, last verification date, source links, and saved-data status.
The separately labelled 2020 household age chart is historical and does not
automatically update from the PSGC population page, which has no age breakdown.

## Local face-verification test bypass

For isolated user-flow testing only, the login endpoint can skip face verification
for an explicit email allowlist. It is disabled by default and the backend refuses
to start with the bypass enabled outside `development`, `test`, or `staging`.
From PowerShell in `backend`, set the values before starting Flask:

```powershell
$env:AUREA_ENV = "development"
$env:AUREA_ENABLE_TEST_FACE_BYPASS = "true"
$env:AUREA_TEST_FACE_BYPASS_EMAILS = "first-test@example.test,second-test@example.test"
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Use only test accounts and isolated data: successful allowlisted password logins
receive a normal authenticated session without camera verification. Do not set
these variables in production. Stop the server and use a fresh terminal to return
to the default, face-verification-required behavior.
