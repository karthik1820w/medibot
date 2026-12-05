"""Shared harness: starts the test server, opens clients as given identities (?as=...)."""
import json, pathlib, subprocess, time, urllib.request, urllib.error
BASE = 'http://127.0.0.1:4173'; HERE = pathlib.Path(__file__).parent
class Server:
    def __enter__(self):
        self.p = subprocess.Popen(['node', 'syncserver.mjs'], cwd=HERE, stdout=subprocess.DEVNULL); time.sleep(1.2); return self
    def __exit__(self, *a): self.p.terminate()
def post(path, body=None):
    try: return urllib.request.urlopen(urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), method='POST')).read()
    except urllib.error.HTTPError as e: return e.read()
def state(): return json.loads(urllib.request.urlopen(BASE + '/sim/state').read())
def reset(): post('/sim/reset')
def rpc(as_, name, data): return json.loads(post('/call', {'as': as_, 'name': name, 'data': data}))   # backend call (same path the UI uses)
def ctx(browser, w=390, h=844, tick=True):
    c = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 800 else 1)
    if tick: c.add_init_script('window.__TICK_MS=1000')
    return c
def open_as(browser, who, w=390, h=844, q='', c=None):
    c = c or ctx(browser, w, h); pg = c.new_page(); pg.goto(f'{BASE}/?as={who}{("&" + q) if q else ""}'); pg.wait_for_timeout(600); return pg
import re
def nav(pg, label):
    item = pg.get_by_role('menuitem', name=re.compile('^' + re.escape(label)))
    if item.count() == 0 or not item.first.is_visible():
        pg.get_by_role('button', name='Open navigation menu').click(); pg.wait_for_timeout(350)
    item.first.click(); pg.wait_for_timeout(400)
def register(pg, name, cond='', meds=(), notes='', admin=False, owner=None):
    """Creates or edits a profile by typing into the real form. meds = [(name, dosage, frequency, instructions), ...]"""
    if admin: nav(pg, 'Patients'); pg.get_by_role('button', name='Add patient', exact=True).click()
    else:
        nav(pg, 'My profile')
        setup = pg.get_by_role('button', name='Set up my profile', exact=True)
        if setup.count() and setup.is_visible(): setup.click()
        else:
            pg.get_by_role('button', name=re.compile(r'^Open patient ')).click()
            pg.get_by_role('button', name='Edit my profile', exact=True).click()
    pg.get_by_label('Full name', exact=True).fill(name)
    if cond: pg.get_by_label('Medical condition', exact=True).fill(cond)
    for i, m in enumerate(meds, 1):
        pg.get_by_role('button', name='Add medicine').click()
        for lab, v in zip(['name', 'dosage', 'frequency', 'instructions'], m): pg.get_by_label(f'Medicine {i} {lab}', exact=True).fill(v)
    if notes: pg.get_by_label('Notes', exact=True).fill(notes)
    if owner: pg.get_by_role('radio', name=owner).click()
    pg.get_by_role('button', name='Save patient' if admin else re.compile(r'^(Create profile|Save profile)$')).click()
    pg.get_by_text(re.compile(r'^Patient ID MB-')).first.wait_for(timeout=5000)
def runner():
    fails = []
    def step(name, fn):
        t = time.time()
        try: fn(); print(f'PASS {name}  ({time.time()-t:.1f}s)')
        except Exception as e: fails.append(name); print(f'FAIL {name}: ' + (str(e).strip().splitlines() or [repr(e)])[0][:220])
    return step, fails

def seed_pending_card(uid='04:a3:2b:1c', who='user1', patient='Test Patient One'):
    """Create a pending card registration through the same backend calls the UI uses (admin pairs reader, assigns user, user scans + confirms)."""
    code = rpc('admin', 'createPairingCode', {'name': 'Test reader'})['out']['code']; dev = json.loads(post('/sim/pair', {'code': code}))['deviceId']
    rpc('admin', 'updateDevice', {'deviceId': dev, 'name': 'Test reader', 'assignedUserIds': [who]})
    pid = rpc(who, 'savePatient', {'name': patient, 'condition': 'Test condition'})['out']['patientId']
    sid = rpc(who, 'startScanSession', {'patientId': pid, 'deviceId': dev})['out']['sessionId']
    post('/sim/uid', {'deviceId': dev, 'uid': uid}); rpc(who, 'confirmCardRegistration', {'sessionId': sid}); return dev, pid
