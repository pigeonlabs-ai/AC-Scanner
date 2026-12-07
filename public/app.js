const $ = id => document.getElementById(id);
const form = $('scan-form');
const lead = $('lead-form');
const demoMode = new URLSearchParams(location.search).get('demo') === '1';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let currentScanId = null;
let polling = false;
let pollFailures = 0;
let pollTimer = null;

function setText(id, value) { $(id).textContent = value; }
function show(id) { $(id).classList.remove('hidden'); }
function hide(id) { $(id).classList.add('hidden'); }
function scrollTo(id) { $(id).scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' }); }
function scanBusy(value) {
  const button = form.querySelector('button');
  button.disabled = value;
  button.setAttribute('aria-busy', String(value));
}
function showWaiting(copy) {
  hide('results');
  show('waiting');
  $('waiting').classList.remove('is-error');
  hide('retry-button');
  setWaitingStatus(demoMode ? 'demo' : 'queued', copy);
  scrollTo('waiting');
}
function setWaitingStatus(status, copy) {
  const demo = status === 'demo';
  const queued = status === 'queued';
  setText('waiting-kicker', demo ? 'OPENING THE SAMPLE' : queued ? 'WAITING FOR SCANNER' : 'SCAN IN PROGRESS');
  $('waiting-title').innerHTML = demo ? 'OPENING THE<br><span>SAMPLE REPORT.</span>' : queued ? 'YOUR SCAN IS<br><span>IN LINE.</span>' : 'CHECKING PUBLIC<br><span>CRYPTOGRAPHY.</span>';
  setText('waiting-copy', copy);
  document.querySelector('.waiting-note').textContent = demo
    ? 'This is illustrative data for the layout. No scan of Google ran.'
    : queued ? 'One scan runs at a time. This job has not started or failed. Save this URL to return later.'
      : 'Discovery and service checks can take several minutes. Save this URL to return later.';
}
function showFailure(copy) {
  $('waiting').classList.add('is-error');
  setText('waiting-kicker', 'SCAN INTERRUPTED');
  $('waiting-title').innerHTML = 'WE COULDN’T<br><span>FINISH THIS ONE.</span>';
  setText('waiting-copy', copy);
  document.querySelector('.waiting-note').textContent = 'No report was produced for this scan. Check the domain and try again.';
  setText('form-message', copy);
  show('retry-button');
  scanBusy(false);
}
function showResult(data) {
  hide('waiting');
  render(data);
  show('results');
  scanBusy(false);
  setText('form-message', demoMode ? 'Illustrative results loaded. No network scan ran.' : 'Scan complete. Your results are ready below.');
  scrollTo('score-section');
  $('score-title').focus({ preventScroll: true });
}

async function loadSample() {
  const data = await api('/sample-report.json');
  showResult(data);
}

if (demoMode) {
  $('target').value = 'google.com';
  $('target').readOnly = true;
  form.querySelector('label').textContent = 'Illustrative domain';
  form.querySelector('button').setAttribute('aria-label', 'View illustrative results');
  setText('form-message', 'Illustrative data for google.com. No Google scan ran.');
  document.querySelector('.restart').href = '/?demo=1';
  document.querySelector('.restart').textContent = 'RESTART SAMPLE';
  document.querySelector('.privacy-note').textContent = 'The contact form is inactive in this illustrative demo.';
  document.querySelector('.cta > p:not(.section-kicker)').textContent = 'A public scan cannot see the code you ship tomorrow. Don’t hire another security engineer to keep up. Pigeon Labs tests your application as you ship and helps fix what matters. This illustrative demo does not collect contact details.';
  $('email').disabled = true;
  lead.querySelector('button').textContent = 'DEMO ONLY';
  lead.querySelector('button').disabled = true;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  scanBusy(true);
  setText('form-message', demoMode ? 'Opening the sample report…' : 'Submitting scan…');
  try {
    if (demoMode) {
      currentScanId = 'sample';
      history.replaceState({}, '', '/?demo=1&scan=sample');
      showWaiting('Loading the bundled scan results…');
      await new Promise(resolve => setTimeout(resolve, 450));
      await loadSample();
      return;
    }
    const data = await api('/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: $('target').value }) });
    currentScanId = data.id;
    history.replaceState({}, '', `/?scan=${encodeURIComponent(data.id)}`);
    showWaiting('Waiting for the worker to finish earlier scans.');
    poll();
  } catch (error) {
    setText('form-message', error.message);
    if (currentScanId) showFailure(error.message);
    scanBusy(false);
  }
});

$('retry-button').addEventListener('click', () => {
  clearTimeout(pollTimer);
  currentScanId = null;
  pollFailures = 0;
  hide('waiting');
  history.replaceState({}, '', demoMode ? '/?demo=1' : '/');
  setText('form-message', demoMode ? 'Illustrative data for google.com. No Google scan ran.' : '');
  scrollTo('start');
  $('target').focus({ preventScroll: true });
});

async function poll() {
  if (polling || !currentScanId) return;
  polling = true;
  try {
    const data = await api(`/api/result?id=${encodeURIComponent(currentScanId)}`);
    pollFailures = 0;
    if (data.status === 'completed') {
      showResult(data);
    } else if (data.status === 'failed') {
      const error = data.error || '';
      showFailure(/name or service not known|nodename nor servname|temporary failure in name resolution/i.test(error)
        ? 'This domain does not resolve. Check the spelling or try the root domain.'
        : /time limit/i.test(error)
          ? 'This scan took too long. Try a more specific subdomain.'
          : 'The scanner did not finish this target. You can try again.');
    } else {
      setWaitingStatus(data.status, data.status === 'running'
        ? 'Discovering subdomains and checking TLS and SSH cryptography.'
        : 'Waiting for the worker to finish earlier scans.');
      pollTimer = setTimeout(poll, 5000);
    }
  } catch (error) {
    pollFailures += 1;
    if (pollFailures >= 3) showFailure('We lost the connection while checking this report. Please try again.');
    else {
      setText('waiting-copy', `${error.message} Retrying…`);
      pollTimer = setTimeout(poll, 8000);
    }
  } finally { polling = false; }
}

function render(data) {
  const r = data.report || {};
  const score = r.readiness_score;
  const kexScore = r.score;
  setText('rail-target', `${data.target.toUpperCase()}${demoMode ? ' · FICTIONAL DEMO' : ''}`);
  if (!demoMode) document.querySelector('.privacy-note').textContent = `We’ll use your email and scanned domain, ${data.target}, to follow up about application security.`;
  document.title = `${data.target} ${demoMode ? 'Illustrative PQC Demo' : 'PQC Readiness'} | Pigeon Labs`;
  setText('score', score == null ? 'N/A' : String(score));
  document.querySelector('.story-score .score-line span').classList.toggle('hidden', score == null);
  setText('score-title', score == null ? 'NO SCORE AVAILABLE.' : score === 100 ? 'PQC ON OBSERVED SERVICES.' : score > 0 ? 'MIGRATION IN PROGRESS.' : 'PQC MIGRATION NEEDED.');
  setText('score-copy', demoMode ? 'These numbers are fictional examples for reviewing the design. No scan of Google ran, and this score says nothing about its actual PQC posture.' : score == null ? 'No HTTPS or SSH endpoint yielded assessable cryptography, so there is no PQC score.' : 'This is the share of assessed public HTTPS and SSH endpoints with PQC safe key exchange. Conventional TLS and certificate health earn no PQC points. Digital signatures and private systems are outside this score.');
  setText('kex-score', kexScore == null ? 'N/A' : String(r.score_safe ?? 0));
  setText('kex-total', kexScore == null ? '' : `/ ${r.score_assessed ?? 0}`);
  document.querySelector('.story-kex .score-line span').classList.toggle('hidden', kexScore == null);
  setText('kex-title', kexScore == null ? 'NO RESULT AVAILABLE.' : kexScore === 100 ? 'PQC KEY EXCHANGE ON ALL.' : kexScore > 0 ? 'PARTIAL PQC ADOPTION.' : 'NO PQC KEY EXCHANGE OBSERVED.');
  setText('kex-copy', demoMode ? `In this fictional example, ${r.score_safe ?? 0} of ${r.score_assessed ?? 0} endpoints show PQC safe key exchange. No Google endpoint was measured.` : kexScore == null ? 'No HTTPS or SSH endpoint yielded an assessable result. An unanswered port is not a passing result.' : `${r.score_safe ?? 0} of ${r.score_assessed ?? 0} assessed HTTPS and SSH endpoints showed PQC safe key exchange. Each assessed endpoint counts once. A missing SSH service does not lower the score.`);
  const web = r.https || {};
  const assessedWeb = web.assessed ?? web.count ?? 0;
  setText('https-figure', assessedWeb ? `${web.hybrid}/${assessedWeb}` : 'N/A');
  setText('https-title', assessedWeb ? (web.hybrid ? 'HYBRID HTTPS FOUND.' : 'NO HYBRID HTTPS OBSERVED.') : web.count ? 'PQC STATUS UNKNOWN.' : 'NO HTTPS OBSERVED.');
  setText('https-copy', demoMode ? 'This fictional example shows how HTTPS results would appear. No Google service was tested.' : assessedWeb ? `${web.hybrid} of ${assessedWeb} assessed HTTPS endpoints use hybrid PQC key exchange. Conventional TLS posture: ${web.score ?? 'unavailable'}/100. That separate score does not measure PQC readiness.` : web.count ? 'HTTPS responded, but the scan could not assess its key exchange. It did not count toward the PQC score.' : 'No HTTPS endpoint was assessed. This may mean the service is unavailable, filtered, or outside the scanned ports.');
  const ssh = r.ssh || {};
  const assessedSsh = ssh.assessed ?? ssh.count ?? 0;
  setText('ssh-figure', assessedSsh ? `${ssh.pqc_safe ?? 0}/${assessedSsh}` : 'N/A');
  setText('ssh-title', assessedSsh ? 'SSH WITH PQC KEY EXCHANGE.' : ssh.count ? 'PQC STATUS UNKNOWN.' : 'NO SSH OBSERVED.');
  setText('ssh-copy', demoMode ? 'This fictional example has no SSH result. No Google service was tested.' : assessedSsh ? `${ssh.pqc_safe ?? 0} of ${assessedSsh} assessed SSH endpoints offered a PQC safe key exchange option. Conventional SSH posture: ${ssh.score ?? 'unavailable'}/100.` : ssh.count ? 'SSH responded, but the scan could not assess its key exchange. It did not count toward the PQC score.' : 'No SSH service was observed on the selected ports. Its absence does not lower the PQC score.');
  setText('surface-figure', String(r.assets ?? 0));
  setText('surface-title', (r.assets || 0) === 1 ? 'SERVICE OBSERVED.' : 'SERVICES OBSERVED.');
  const discoveredCount = r.hosts?.length ?? r.subdomains ?? 0;
  setText('surface-copy', demoMode ? 'This fictional scan illustrates the host and service screens. No Google hosts were probed.' : `The scan discovered ${discoveredCount} host${discoveredCount === 1 ? '' : 's'} and recorded ${r.assets ?? 0} service result${r.assets === 1 ? '' : 's'}. The next screens show each host and the selected ports.`);
  if (demoMode) document.querySelector('.story-hosts .story-copy').textContent = 'These sample hosts illustrate the lineup. Their results are invented for this demo.';
  const hosts = r.hosts || [];
  setText('host-count', String(hosts.length).padStart(2, '0'));
  const hostList = $('host-list');
  hostList.replaceChildren();
  for (const [index, host] of hosts.entries()) {
    const row = document.createElement('li');
    const number = document.createElement('span');
    number.className = 'host-index';
    number.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('strong');
    name.className = 'host-name';
    name.textContent = host.host;
    const measure = document.createElement('div');
    measure.className = 'host-measure';
    const ratio = document.createElement('span');
    ratio.className = 'host-ratio';
    ratio.textContent = host.assessed ? `${host.pqc_safe}/${host.assessed} PQC KEY EXCHANGE` : 'NO CRYPTO DATA';
    const track = document.createElement('span');
    track.className = 'host-track';
    const fill = document.createElement('span');
    fill.style.width = `${host.score ?? 0}%`;
    track.append(fill);
    measure.append(ratio, track);
    const status = document.createElement('span');
    status.className = 'host-status';
    status.textContent = !host.resolved ? 'NO DNS' : !host.assessed ? 'NOT ASSESSED' : host.score === 100 ? 'PQC OBSERVED' : host.score > 0 ? 'PARTIAL' : 'CLASSICAL';
    row.append(number, name, measure, status);
    hostList.append(row);
  }
  const ports = r.ports || [];
  setText('port-count', String(ports.length).padStart(2, '0'));
  const resolved = ports[0]?.resolved_hosts ?? 0;
  setText('port-copy', demoMode ? 'These are example port results. No Google ports were checked.' : `${ports.length} ports were selected across ${resolved} resolved host${resolved === 1 ? '' : 's'}. Here is where a service responded.`);
  const portList = $('port-list');
  portList.replaceChildren();
  for (const port of ports) {
    const row = document.createElement('div');
    row.className = 'port-row';
    const number = document.createElement('strong');
    number.className = 'port-number';
    number.textContent = port.port;
    const kind = document.createElement('span');
    kind.className = 'port-type';
    kind.textContent = port.protocol;
    const observed = document.createElement('span');
    observed.className = 'port-observed';
    observed.textContent = `SERVICE ON ${port.observed_hosts} OF ${port.resolved_hosts} HOST${port.resolved_hosts === 1 ? '' : 'S'}`;
    row.append(number, kind, observed);
    portList.append(row);
  }
  setText('next-copy', demoMode ? 'These findings demonstrate the report layout. They are fictional and are not findings about Google.' : r.issues?.length ? 'These are the first migration targets identified by the scan. A broader review can account for systems this scan cannot see.' : 'No priority findings were generated from the observed services. A full review can still uncover gaps outside this scan.');
  const list = $('issue-list');
  list.replaceChildren();
  for (const issue of (r.issues || []).slice(0, 3)) {
    const item = document.createElement('div');
    const title = document.createElement('strong');
    const detail = document.createElement('span');
    title.textContent = issue.title;
    detail.textContent = demoMode ? 'Illustrative finding only. No Google service was assessed.' : issue.detail;
    item.append(title, detail);
    list.append(item);
  }
  document.querySelectorAll('.story, .cta').forEach(section => observer.observe(section));
}

lead.addEventListener('submit', async event => {
  event.preventDefault();
  if (!currentScanId) return;
  if (demoMode) {
    setText('lead-message', 'Preview complete.');
    return;
  }
  const button = lead.querySelector('button');
  button.disabled = true;
  setText('lead-message', 'Sending…');
  try {
    await api('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('email').value, scanId: currentScanId, website: lead.elements.website.value }) });
    setText('lead-message', 'Thanks. We’ll be in touch.');
    lead.reset();
  } catch (error) {
    setText('lead-message', error.message);
    button.disabled = false;
  }
});

const progress = {
  'score-section': '01 / 08 · OVERALL',
  'kex-section': '02 / 08 · PQC',
  'https-section': '03 / 08 · HTTPS',
  'ssh-section': '04 / 08 · SSH',
  'surface-section': '05 / 08 · SURFACE',
  'hosts-section': '06 / 08 · HOSTS',
  'ports-section': '07 / 08 · PORTS',
  'next-section': '08 / 08 · FINDINGS',
  contact: 'NEXT STEP · CONTACT'
};
const observer = new IntersectionObserver(entries => {
  const active = entries.filter(entry => entry.isIntersecting)
    .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
  for (const entry of entries) if (entry.isIntersecting) entry.target.classList.add('visible');
  if (active) setText('rail-progress', progress[active.target.id]);
}, { threshold: [0.2, 0.5, 0.8] });

const saved = new URLSearchParams(location.search).get('scan');
if (demoMode && saved === 'sample') {
  currentScanId = saved;
  showWaiting('Loading the bundled scan results…');
  loadSample().catch(error => showFailure(error.message));
} else if (saved && /^[0-9a-f-]{36}$/i.test(saved)) {
  currentScanId = saved;
  showWaiting('Loading your scan status…');
  poll();
}
