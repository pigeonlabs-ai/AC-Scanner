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
  setText('waiting-kicker', demoMode ? 'OPENING THE SAMPLE' : 'SCAN IN PROGRESS');
  $('waiting-title').innerHTML = demoMode ? 'OPENING THE<br><span>SAMPLE REPORT.</span>' : 'CHECKING PUBLIC<br><span>CRYPTOGRAPHY.</span>';
  setText('waiting-copy', copy);
  document.querySelector('.waiting-note').textContent = demoMode
    ? 'These results come from the bundled AC Scanner sample. No new scan is running.'
    : 'Full discovery can take several minutes. Keep this tab open, or save its URL to return later.';
  scrollTo('waiting');
}
function showFailure(copy) {
  $('waiting').classList.add('is-error');
  setText('waiting-kicker', 'SCAN INTERRUPTED');
  $('waiting-title').innerHTML = 'WE COULDN’T<br><span>FINISH THIS ONE.</span>';
  setText('waiting-copy', copy);
  setText('form-message', copy);
  show('retry-button');
  scanBusy(false);
}
function showResult(data) {
  hide('waiting');
  render(data);
  show('results');
  scanBusy(false);
  setText('form-message', demoMode ? 'Sample report ready. No network scan ran.' : 'Scan complete. Your results are ready below.');
  scrollTo('score-section');
  $('score-title').focus({ preventScroll: true });
}

async function loadSample() {
  const data = await api('/sample-report.json');
  showResult(data);
}

if (demoMode) {
  show('demo-banner');
  $('target').value = 'qubitac.com';
  $('target').readOnly = true;
  form.querySelector('label').textContent = 'SAMPLE DOMAIN';
  form.querySelector('button').textContent = 'VIEW SAMPLE SCAN';
  setText('form-message', 'Previewing the bundled qubitac.com sample. No network scan will run.');
  document.querySelector('.restart').href = '/?demo=1';
  document.querySelector('.restart').textContent = 'RESTART SAMPLE';
  document.querySelector('.privacy-note').textContent = 'Preview only: email will not be sent or saved.';
  document.querySelector('.cta > p:not(.section-kicker)').textContent = 'In the live site, visitors can ask Pigeon Labs to review their findings. This preview does not send or save email.';
  lead.querySelector('button').textContent = 'PREVIEW CONTACT';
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
    showWaiting('Your scan is queued. We will begin shortly.');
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
  setText('form-message', demoMode ? 'Previewing the bundled qubitac.com sample. No network scan will run.' : 'Enter a domain or URL. We scan its public web and SSH services.');
  scrollTo('prelude');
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
      showFailure('The scanner did not finish this target. You can try again.');
    } else {
      setText('waiting-copy', data.status === 'running' ? 'Discovering subdomains and checking TLS and SSH cryptography.' : 'Your scan is queued. We will begin shortly.');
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
  const score = r.score;
  setText('rail-target', `${data.target.toUpperCase()}${demoMode ? ' · SAMPLE' : ''}`);
  document.title = `${data.target} PQC Readiness${demoMode ? ' Sample' : ''} | Pigeon Labs`;
  setText('score', score == null ? 'N/A' : String(score));
  document.querySelector('.score-line span').classList.toggle('hidden', score == null);
  setText('score-title', score == null ? 'NO SCORE AVAILABLE.' : score >= 70 ? 'PQC ADOPTION OBSERVED.' : score >= 35 ? 'PARTIAL PQC ADOPTION.' : score > 0 ? 'EARLY PQC ADOPTION.' : 'NO PQC ADOPTION OBSERVED.');
  const scoredServices = (r.https?.count || 0) + (r.ssh?.count || 0);
  setText('score-copy', score == null ? 'No assessable cryptographic services were observed. A broader review may still be needed.' : `This is the scanner’s PQC readiness score for ${scoredServices} observed TLS and SSH service${scoredServices === 1 ? '' : 's'}. It measures hybrid key exchange and PQC signatures, not your entire application.`);
  const web = r.https || {};
  setText('https-figure', web.count ? `${web.hybrid}/${web.count}` : 'N/A');
  setText('https-title', web.count ? 'HYBRID HTTPS ENDPOINTS.' : 'NO HTTPS OBSERVED.');
  setText('https-copy', web.count ? `${web.hybrid} of ${web.count} observed HTTPS endpoints use hybrid PQC key exchange. Conventional TLS posture: ${web.score ?? 'unavailable'}/100. That separate score does not measure PQC readiness.` : 'No HTTPS endpoint was assessed. This may mean the service is unavailable, filtered, or outside the scanned ports.');
  const ssh = r.ssh || {};
  setText('ssh-figure', ssh.count ? `${ssh.count}` : 'N/A');
  setText('ssh-title', ssh.count ? 'SSH ENDPOINTS OBSERVED.' : 'NO SSH OBSERVED.');
  setText('ssh-copy', ssh.count ? `The scanner observed ${ssh.count} SSH endpoint${ssh.count === 1 ? '' : 's'}. SSH security posture score: ${ssh.score ?? 'unavailable'}/100.` : 'No SSH service was observed on the scanned ports. That is not evidence that SSH is absent everywhere.');
  setText('surface-figure', String(r.assets ?? 0));
  setText('surface-title', (r.assets || 0) === 1 ? 'SERVICE OBSERVED.' : 'SERVICES OBSERVED.');
  setText('surface-copy', `The scan discovered ${r.subdomains ?? 0} subdomain${r.subdomains === 1 ? '' : 's'} and assessed ${r.assets ?? 0} exposed service${r.assets === 1 ? '' : 's'}. Results reflect the public surface visible at scan time.`);
  setText('next-copy', r.issues?.length ? 'These are the first migration targets identified by the scan. A broader review can account for systems this scan cannot see.' : 'No priority findings were generated from the observed services. A full review can still uncover gaps outside this scan.');
  const list = $('issue-list');
  list.replaceChildren();
  for (const issue of (r.issues || []).slice(0, 3)) {
    const item = document.createElement('div');
    const title = document.createElement('strong');
    const detail = document.createElement('span');
    title.textContent = issue.title;
    detail.textContent = issue.detail;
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
  'score-section': '01 / 05 · READINESS',
  'https-section': '02 / 05 · HTTPS',
  'ssh-section': '03 / 05 · SSH',
  'surface-section': '04 / 05 · SURFACE',
  'next-section': '05 / 05 · FINDINGS',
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
