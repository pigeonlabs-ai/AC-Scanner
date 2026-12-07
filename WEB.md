# Pigeon Labs PQC readiness site

The original AC Scanner remains the scan engine. This addition wraps it in a public site with a queue, a container worker, Supabase persistence, and a scroll-driven results walkthrough.

## Architecture

1. A visitor enters a domain or URL in the Vercel-hosted site. The API normalizes it to a domain and creates a queued row in Supabase. IP inputs and custom ports are intentionally excluded.
2. The worker claims one job, checks that the root domain resolves only to public addresses, and runs `scan.sh <domain> --web --ssh` in a temporary directory. Discovery is capped at 100 hosts. DNS results containing non-public addresses are excluded.
3. The worker saves the full CBOM, scan statistics, and a small result summary in the scanner Supabase project. The site polls by scan ID and presents a public PQC readiness estimate, then the observed PQC key exchange score, HTTPS, SSH, visible surface, a host lineup, selected ports, findings, and a contact form.
4. The contact form looks up the completed scan and sends the email and scanned domain to the Pigeon Labs website lead API. That API stores the sales request in its own lead database and handles owner notification.
5. During a scan, a visitor may request one email containing the result link. This is separate from the contact form. The scanner database stores this notification request and the worker sends it through Resend after the scan completes or fails. The worker uses a claim token so replicas do not send the same request concurrently.

The headline score is `round(100 × PQC safe assessed endpoints / all assessed HTTPS and SSH endpoints)`. Each assessed endpoint counts once. Classical TLS and certificate health earn no PQC credit, and a missing SSH service does not lower the score. The second screen shows the numerator and denominator behind the percentage. If no endpoint was assessed, the score is unavailable. Digital signatures are not included because the scanner does not yet assess PQC signature adoption. This is a product metric for observed public key exchange, not a NIST score or proof that an entire application is quantum safe. Scan coverage, unassessed services, and private systems remain outside the score. The original scanner's overall security health score remains in the stored report as `security_score` but is not presented as PQC readiness.

The host lineup includes discovered names that did not resolve or yield assessable cryptography, clearly marked as such. The selected ports screen reports where a service responded across resolved hosts. A missing response does not prove a port is closed. The Google.com demo is illustrative data, not a scan of Google. It shows five selected web ports; the live worker selects five web ports and two SSH ports.

## Setup

1. Create a dedicated scanner Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL editor. This database holds scans and reports. The existing Pigeon Labs website handles lead storage separately.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in both Vercel and the worker. Keep the service role key server-side only. See `.env.example`.
3. Import this repository into Vercel with the project Root Directory set to the repository root, not `api`. The root `public/` directory contains the static site and `api/` contains Node functions. `vercel.json` selects the Other framework and the `public` output directory. Leave the build command empty.
4. Enable Web Analytics for the Vercel project in its Analytics settings. The static page includes the Vercel tracking script.
5. Deploy the worker as a Railway persistent service in a dedicated project with no other services and no public domain. Connect this repository and set `RAILWAY_DOCKERFILE_PATH=Dockerfile.worker`, `SCANNER_BASE_IMAGE` to the licensed upstream scanner image, plus the same Supabase variables. Railway supports long running workers and custom Dockerfile paths. The worker copies the local scanner sources over the base toolchain. For a local build, pass the image using `docker build --build-arg SCANNER_BASE_IMAGE=your_image -f Dockerfile.worker -t pigeon-pqc-worker .`.
6. Keep the worker away from internal services and cloud metadata addresses. Its outbound connections should reach public DNS and scan targets only. This is required because the scanner resolves hostnames during probing, and DNS can change between resolution and connection. A dedicated Railway project keeps it off the private network of any other application services; enforce stricter egress controls if your hosting setup supports them.
7. Run [`supabase/migrations/20261207_scan_notifications.sql`](supabase/migrations/20261207_scan_notifications.sql) in the scanner Supabase SQL editor before deploying this version of the worker. Add `RESEND_API_KEY` and `SCAN_NOTIFICATION_FROM` to the Railway worker variables. Use `Pigeon Labs <scans@mail.pigeonlabs.nyc>` as the sender because `mail.pigeonlabs.nyc` is verified in Resend. The website needs no email provider key. The notification form sends a single transactional email about the scan and does not add the visitor to the sales lead database.

The worker processes one scan at a time per replica. Each claim has a unique token and a heartbeat. Jobs with no heartbeat for 20 minutes after a worker interruption are retried once. A previous worker cannot save a result after another worker takes over. The public API limits a requester to five scans per hour and reuses a recent result for the same domain for 24 hours. The worker stops each scan after `SCAN_TIMEOUT_MS` (default 10 minutes).

The queue accepts at most 20 waiting jobs. The worker records its current scan stage and updates the timestamp while a stage runs. The site displays those stages rather than an estimated completion percentage. For an existing Supabase project, run [`supabase/migrations/20261207_worker_leases.sql`](supabase/migrations/20261207_worker_leases.sql) in the SQL editor. It includes the previous queue and progress migration. New projects can run the full schema. Deploy the worker before increasing its Railway replica count.

For existing scanner databases, run [`supabase/migrations/20261207_reuse_scans_24_hours.sql`](supabase/migrations/20261207_reuse_scans_24_hours.sql) to extend scan reuse to 24 hours. New databases get this window from the full schema.

For broad root domains, the worker retains up to 100 discovered hosts, caps subdomain discovery at two minutes, and probes TLS and SSH endpoints concurrently. The score still counts only endpoints whose cryptography could be assessed. A submitted subdomain has a narrower discovery scope than its root domain, so the two reports may cover different hosts.

The 100 names are selected candidates, not 100 assessed services. The worker now prioritizes the submitted domain, common public service names, and shallower subdomains before less likely hosts. Resolved names without an assessable HTTPS or SSH response remain visible in the lineup for scope but do not enter the score.

## Local checks

`npm run check` validates JavaScript and Python syntax. `npm test` checks target validation, DNS filtering, and normalization of the illustrative CBOM. Run `npm run dev` for a clearly labeled local demo at `http://localhost:4173/?demo=1`; it walks through illustrative results for google.com without scanning Google or saving email. Generate the demo again with `python3 dev/generate_sample.py`. The demo reads `public/sample-report.json`, so the same URL query works on any static deployment without a database or worker. For the real API locally, use `npm run dev:vercel` with Supabase configured and the worker running.

The original scanner is AGPL-3.0 licensed. Keep its license and source attribution when distributing or hosting this derivative service.
