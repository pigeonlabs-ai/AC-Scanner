# Pigeon Labs PQC readiness site

The original AC Scanner remains the scan engine. This addition wraps it in a public site with a queue, a container worker, Supabase persistence, and a scroll-driven results walkthrough.

## Architecture

1. A visitor enters a domain or URL in the Vercel-hosted site. The API normalizes it to a domain and creates a queued row in Supabase. IP inputs and custom ports are intentionally excluded.
2. The worker claims one job, checks that the root domain resolves only to public addresses, and runs `scan.sh <domain> --web --ssh` in a temporary directory. Discovery is capped at 100 hosts. DNS results containing non-public addresses are excluded.
3. The worker saves the full CBOM, scan statistics, and a small result summary in Supabase. The site polls by scan ID and presents a public PQC readiness estimate, then the observed PQC key exchange score, HTTPS, SSH, visible surface, a host lineup, selected ports, findings, and a contact form.
4. Contact requests are saved in `leads`; no email is sent automatically.

The first score is a website specific public PQC readiness estimate. Observed PQC safe key exchange across assessed HTTPS and SSH endpoints earns up to 90 points. The mean of available conventional TLS, certificate, and SSH component scores earns up to 10 points. If no hygiene component is available, those 10 points are not awarded. A missing SSH service does not lower either score. The second score is the percentage of assessed HTTPS and SSH endpoints with observed PQC safe key exchange. Digital signatures are not included because the scanner currently fixes its signature component at zero. A blank score means no assessable TLS or SSH service was observed. The scan is a point in time public exposure assessment, not proof that an entire application is quantum safe. The original scanner's overall security health score remains in the stored report as `security_score` but is not presented as PQC readiness.

The host lineup includes discovered names that did not resolve or yield assessable cryptography, clearly marked as such. The selected ports screen reports where a service responded across resolved hosts. A missing response does not prove a port is closed. The sample report reflects a historical web scan with five selected ports; the live worker selects five web ports and two SSH ports.

## Setup

1. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in its SQL editor.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in both Vercel and the worker. Keep the service role key server-side only. See `.env.example`.
3. Import this repository into Vercel. The root `public/` directory contains the static site and `api/` contains Node functions. No build command or framework preset is needed.
4. Deploy the worker as a Railway persistent service in a dedicated project with no other services and no public domain. Connect this repository and set `RAILWAY_DOCKERFILE_PATH=Dockerfile.worker`, plus the same Supabase variables. Railway supports long-running workers and custom Dockerfile paths. The image reuses the upstream `qubitac/acscanner` toolchain and copies the local scanner sources over it. A local build is `docker build -f Dockerfile.worker -t pigeon-pqc-worker .`.
5. Keep the worker away from internal services and cloud metadata addresses. Its outbound connections should reach public DNS and scan targets only. This is required because the scanner resolves hostnames during probing, and DNS can change between resolution and connection. A dedicated Railway project keeps it off the private network of any other application services; enforce stricter egress controls if your hosting setup supports them.

The worker processes one scan at a time per replica. Jobs that remain running for 20 minutes after a worker interruption are retried once. The public API limits a requester to five scans per hour and reuses a recent result for the same domain for 10 minutes. The worker stops each scan after `SCAN_TIMEOUT_MS` (default 10 minutes).

## Local checks

`npm run check` validates JavaScript and Python syntax. `npm test` checks target validation, DNS filtering, and normalization of the repository's sample CBOM. Run `npm run dev` for a clearly labeled local demo at `http://localhost:4173/?demo=1`; it walks through bundled sample results without scanning a target or saving email. The demo reads `public/sample-report.json`, so the same URL query works on any static deployment without a database or worker. For the real API locally, use `npm run dev:vercel` with Supabase configured and the worker running.

The original scanner is AGPL-3.0 licensed. Keep its license and source attribution when distributing or hosting this derivative service.
