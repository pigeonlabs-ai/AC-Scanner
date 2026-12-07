# Pigeon Labs PQC Scanner

A public website for checking observed post quantum key exchange on a domain. Visitors enter one domain, then see a scroll based report with an overall observed PQC score, HTTPS and SSH posture, discovered hosts, selected ports, and a way to request help.

The score is the percentage of assessed public HTTPS and SSH endpoints that showed or offered a PQC safe key exchange. Conventional TLS and certificate health do not earn PQC points. Digital signatures, private systems, and services without enough scan data are outside the score.

## Architecture

Vercel hosts the website and its API. A dedicated Supabase project stores scan jobs, live stage updates, and results. A separate worker runs the scanner and saves results. The queue accepts up to 20 waiting jobs. The worker selects up to 100 public host candidates associated with the submitted domain, then checks selected web and SSH ports. Contact requests go to the Pigeon Labs website lead API with the scanned domain.
Visitors may also request a single email when their scan finishes. Those notification requests remain in the scanner database and are delivered by the worker through Resend. This is separate from the contact form.

## Local preview

Run `npm run dev` and open `http://localhost:4173/?demo=1`. The Google.com walkthrough uses explicitly illustrative data. It does not scan Google or save contact details. Run `npm test` and `npm run check` for the repository checks.

## Deployment

See [WEB.md](WEB.md) for setup, environment variables, and the worker deployment sequence. The [database schema](supabase/schema.sql) must be installed before the worker and website can process live scans.

## License

The scanner sources retain their original copyright notices and are distributed under the [GNU Affero General Public License](LICENSE). Preserve those notices when modifying or deploying this derivative work.
