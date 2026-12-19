const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Clips play while on screen, unless paused or motion is reduced. */
const seen = new IntersectionObserver((entries) => {
  for (const { target: v, isIntersecting } of entries) {
    v.dataset.seen = isIntersecting ? '1' : '';
    if (isIntersecting && !v.dataset.off) v.play().catch(() => {});
    else v.pause();
  }
}, { threshold: 0.35 });
for (const v of $$('video[data-auto]')) {
  const b = $('.pause', v.parentElement);
  const label = () => {
    const off = Boolean(v.dataset.off);
    b.textContent = off ? 'Play' : 'Pause';
    b.classList.toggle('off', off);
  };
  if (calm) v.dataset.off = '1';
  b.hidden = false;
  label();
  b.onclick = () => {
    v.dataset.off = v.dataset.off ? '' : '1';
    if (v.dataset.off) v.pause();
    else v.play().catch(() => {});
    label();
  };
  seen.observe(v);
}

/* The robot looks at the pointer. */
const eyes = $('#eyes');
if (!calm && matchMedia('(hover: hover)').matches) {
  addEventListener('pointermove', (e) => {
    const r = eyes.ownerSVGElement.getBoundingClientRect();
    if (r.bottom < 0) return;
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height * 0.75);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 200);
    eyes.setAttribute('transform', `translate(${(dx / d) * 14 * k} ${(dy / d) * 8 * k})`);
  }, { passive: true });
}

/* How it works */
const FOLDERS = [['Marketing', 24], ['Projects', 27], ['Research', 28], ['Security', 31], ['Templates', 32]];
const FILES = ['Access review Q4.xlsx', 'Backup schedule.txt', 'Incident runbook.docx', 'Password policy.pdf', 'Pen test findings.xlsx', 'Vendor risk checklist.docx'];
const call = '<small>The model picks</small><pre>click { ref: 31 }</pre>';
const STEPS = [
  { alt: 'a file list with numbered folders beside the text outline the model receives', log: `<small>What the model receives</small><pre>heading "My files"\n${FOLDERS.map(([n, r]) => `[${r}] button "${n}"`).join('\n')}</pre>` },
  { alt: 'the cursor on the Security folder beside the tool call the model made', log: call },
  { alt: 'the Security folder is open beside what WebHand reported', log: `${call}<small>WebHand reports</small><pre>Clicked button "Security".\nHeading is now "Security".\n6 new items.</pre>` },
  { alt: 'the Security folder is open beside the finished result', log: '<div class="ok"><b>Task complete</b>Opened Security. It has 6 files, including Access review Q4.xlsx and Incident runbook.docx.</div>' },
];
const demo = $('.demo');
function show(i) {
  const open = i > 1;
  demo.dataset.step = i;
  demo.setAttribute('aria-label', `Illustration: ${STEPS[i].alt}`);
  $('#d-title').textContent = open ? 'Security' : 'My files';
  $('#d-rows').innerHTML = open
    ? FILES.map((f) => `<li>${f}</li>`).join('')
    : FOLDERS.map(([n, r]) => `<li${i === 1 && r === 31 ? ' class="hit"' : ''}>${n}<i>${r}</i></li>`).join('');
  $('#d-log').innerHTML = STEPS[i].log;
  for (const b of $$('.steps button')) b.setAttribute('aria-pressed', String(Number(b.dataset.s) === i));
}
for (const b of $$('.steps button')) b.onclick = () => show(Number(b.dataset.s));
show(0);

/* Tool filter */
const tools = $$('.tools li');
/* Phones start with one group, so the list isn't endless. */
let group = matchMedia('(max-width: 600px)').matches ? 'reading' : '';
function filter() {
  const q = $('#q').value.trim().toLowerCase();
  let n = 0;
  for (const li of tools) {
    const hit = (!group || li.dataset.g === group) && li.textContent.toLowerCase().includes(q);
    li.hidden = !hit;
    if (hit) n++;
  }
  for (const b of $$('.filter button')) b.setAttribute('aria-pressed', String(b.dataset.f === group));
  $('#count').textContent = n ? `Showing ${n} of ${tools.length}` : 'No tool matches. Try another word.';
}
$('.filter').hidden = false;
$('#q').oninput = filter;
for (const b of $$('.filter button')) {
  b.onclick = () => {
    group = b.dataset.f;
    filter();
  };
}
filter();

/* Copy buttons */
for (const b of $$('.copy')) {
  b.onclick = async () => {
    try {
      await navigator.clipboard.writeText($('code', b.parentElement).textContent);
      b.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren($('code', b.parentElement));
      b.textContent = 'Selected';
    }
    setTimeout(() => { b.textContent = 'Copy'; }, 1800);
  };
}

/* Close the menu after a choice, a click outside or Escape. */
const menu = $('.menu');
addEventListener('click', (e) => { if (!e.target.closest('.menu summary')) menu.open = false; });
addEventListener('keydown', (e) => { if (e.key === 'Escape') menu.open = false; });
