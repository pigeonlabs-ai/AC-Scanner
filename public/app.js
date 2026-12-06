const $ = id => document.getElementById(id);
const form = $('scan-form');
const lead = $('lead-form');
const demoMode = new URLSearchParams(location.search).get('demo') === '1';
let currentScanId = null;
let polling = false;

function setText(id, value) { $(id).textContent = value; }
function show(id) { $(id).classList.remove('hidden'); }
function hide(id) { $(id).classList.add('hidden'); }

if (demoMode) {
  show('demo-banner');
  $('target').value = 'qubitac.com';
  $('target').readOnly = true;
  form.querySelector('label').textContent = 'SAMPLE DOMAIN';
  form.querySelector('button').textContent = 'VIEW SAMPLE SCAN';
  setText('form-message', 'Previewing the bundled qubitac.com sample. No network scan will run.');
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  setText('form-message', 'Submitting scan…');
  try {
    const data = await api('/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: $('target').value }) });
    currentScanId = data.id;
    history.replaceState({}, '', `/?${demoMode ? 'demo=1&' : ''}scan=${encodeURIComponent(data.id)}`);
    show('waiting');
    $('waiting').scrollIntoView({ behavior: 'smooth' });
    poll();
  } catch (error) {
    setText('form-message', error.message);
    button.disabled = false;
  }
});

async function poll() {
  if (polling || !currentScanId) return;
  polling = true;
  try {
    const data = await api(`/api/result?id=${encodeURIComponent(currentScanId)}`);
    if (data.status === 'completed') {
      hide('waiting');
      render(data);
      show('results');
      $('score-section').scrollIntoView({ behavior: 'smooth' });
    } else if (data.status === 'failed') {
      setText('waiting-copy', 'This scan did not finish. Please try again later.');
      setText('form-message', 'The scan failed. You can submit it again.');
      form.querySelector('button').disabled = false;
    } else {
      setText('waiting-copy', data.status === 'running' ? 'Discovering subdomains and checking TLS and SSH cryptography.' : 'Your scan is queued. We will begin shortly.');
      setTimeout(poll, 5000);
    }
  } catch (error) {
    setText('waiting-copy', `${error.message} Retrying…`);
    setTimeout(poll, 8000);
  } finally { polling = false; }
}

function render(data) {
  const r = data.report || {};
  const score = r.score;
  setText('rail-target', data.target.toUpperCase());
  setText('score', score == null ? '—' : String(score));
  setText('score-title', score == null ? 'NO READINESS SCORE YET.' : score >= 70 ? 'A STRONG START.' : score >= 35 ? 'THE SHIFT HAS BEGUN.' : 'THE WORK STARTS HERE.');
  const scoredServices = (r.https?.count || 0) + (r.ssh?.count || 0);
  setText('score-copy', score == null ? 'No assessable cryptographic services were observed. A broader review may still be needed.' : `This is the scanner’s post-quantum readiness score for ${scoredServices} observed TLS and SSH service${scoredServices === 1 ? '' : 's'}. It measures hybrid key exchange and quantum-safe signatures, not your entire application.`);
  const web = r.https || {};
  setText('https-figure', web.count ? `${web.hybrid}/${web.count}` : '—');
  setText('https-title', web.count ? 'HYBRID HTTPS ENDPOINTS.' : 'NO HTTPS OBSERVED.');
  setText('https-copy', web.count ? `${web.hybrid} of ${web.count} observed HTTPS endpoints use hybrid post-quantum key exchange. TLS posture score: ${web.score ?? 'unavailable'}/100.` : 'No HTTPS endpoint was assessed. This may mean the service is unavailable, filtered, or outside the scanned ports.');
  const ssh = r.ssh || {};
  setText('ssh-figure', ssh.count ? `${ssh.count}` : '—');
  setText('ssh-title', ssh.count ? 'SSH ENDPOINTS OBSERVED.' : 'NO SSH OBSERVED.');
  setText('ssh-copy', ssh.count ? `The scanner observed ${ssh.count} SSH endpoint${ssh.count === 1 ? '' : 's'}. SSH security posture score: ${ssh.score ?? 'unavailable'}/100.` : 'No SSH service was observed on the scanned ports. That is not evidence that SSH is absent everywhere.');
  setText('surface-figure', String(r.assets ?? 0));
  setText('surface-title', (r.assets || 0) === 1 ? 'SERVICE OBSERVED.' : 'SERVICES OBSERVED.');
  setText('surface-copy', `The scan discovered ${r.subdomains ?? 0} subdomain${r.subdomains === 1 ? '' : 's'} and assessed ${r.assets ?? 0} exposed service${r.assets === 1 ? '' : 's'}. Results reflect the public surface visible at scan time.`);
  setText('next-copy', r.issues?.length ? 'Here are the first places we would look. A deeper assessment can turn these signals into a migration plan.' : 'No priority findings were generated from the observed services. A full review can still uncover gaps outside this scan.');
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
  document.querySelectorAll('.story').forEach(section => observer.observe(section));
}

lead.addEventListener('submit', async event => {
  event.preventDefault();
  if (!currentScanId) return;
  if (demoMode) {
    setText('lead-message', 'Demo only. No email was sent or saved.');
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

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) entry.target.classList.add('visible');
}, { threshold: 0.2 });

const saved = new URLSearchParams(location.search).get('scan');
if (saved && /^[0-9a-f-]{36}$/i.test(saved)) {
  currentScanId = saved;
  show('waiting');
  poll();
}
