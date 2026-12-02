"""Two real app clients (User = alice, Admin = root) against one shared live store. Asserts real-time propagation
with no reloads. Run: python3 sync_tests.py  (starts syncserver.mjs itself)."""
import json, os, re, socket, subprocess, sys, time, urllib.request, pathlib
from playwright.sync_api import sync_playwright, expect
with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0)); PORT = sock.getsockname()[1]
BASE = f'http://127.0.0.1:{PORT}'; HERE = pathlib.Path(__file__).parent; fails = []
server_env = os.environ.copy(); server_env['PORT'] = str(PORT)
srv = subprocess.Popen(['node', 'syncserver.mjs'], cwd=HERE, stdout=subprocess.DEVNULL, env=server_env); time.sleep(1.2)
post = lambda path, body=None: urllib.request.urlopen(urllib.request.Request(BASE + path, data=json.dumps(body or {}).encode(), method='POST')).read()
def step(name, fn):
    t = time.time()
    try: fn(); print(f'PASS {name}  ({time.time()-t:.1f}s)')
    except Exception as e: fails.append(name); print(f'FAIL {name}: ' + ascii(str(e).strip().splitlines()[0] if str(e).strip() else repr(e))[:200])
try:
    post('/sim/reset')
    with sync_playwright() as p:
        b = p.chromium.launch()
        mk = lambda who: (lambda c: (c.add_init_script('window.__TICK_MS=1000'), c.new_page())[1])(b.new_context(viewport={'width': 390, 'height': 844}))
        ctx_u = b.new_context(viewport={'width': 390, 'height': 844}); ctx_u.add_init_script('window.__TICK_MS=1000'); U = ctx_u.new_page()
        ctx_a = b.new_context(viewport={'width': 390, 'height': 844}); ctx_a.add_init_script('window.__TICK_MS=1000'); A = ctx_a.new_page()
        U.goto(f'{BASE}/sync.html?as=alice'); A.goto(f'{BASE}/sync.html?as=root'); U.wait_for_timeout(800)
        def tab(pg, n):
            target = pg.get_by_role('tab', name=n, exact=True)
            if not target.count():
                pg.get_by_role('button', name='Open navigation').click()
            pg.get_by_role('tab', name=n, exact=True).click()
        T = 3000  # propagation budget (ms)

        def t1():
            expect(A.get_by_text('Margaret Okafor')).to_be_visible(timeout=T); expect(A.get_by_text('Priya Nair')).to_be_visible(timeout=T)
            assert U.get_by_text('Priya Nair').count() == 0
            U.get_by_role('textbox', name='New patient name').fill('Live Patient'); U.get_by_role('button', name='Save patient record').click()
            expect(A.get_by_text('Live Patient')).to_be_visible(timeout=T)           # admin sees user's new patient, no refresh
        step('User adds a patient -> Admin sees it live', t1)

        def t2():
            tab(A, 'approvals'); expect(A.get_by_text('Nothing waiting for approval.')).to_be_visible(timeout=T)
            U.get_by_role('button', name='Scan / register card').first.click(); U.wait_for_timeout(300); U.get_by_role('button', name='Start scan').click()
            expect(U.get_by_text('Hold the card to the reader')).to_be_visible(timeout=T)
            post('/sim/uid', {'deviceId': 'dev_1', 'uid': 'ZZ-not-hex'}); U.wait_for_timeout(400)
            assert U.get_by_text('not saved yet').count() == 0                         # malformed UID ignored
            post('/sim/uid', {'deviceId': 'dev_1', 'uid': '04:a3:2b:1c'})          # ESP32 reports (messy format on purpose)
            expect(U.get_by_text('04A32B1C (not saved yet)')).to_be_visible(timeout=T)   # UID normalised, NOT saved
            assert A.get_by_text('pending').count() == 0                                # admin sees nothing before confirm
            U.get_by_role('button', name='Confirm and save').click()
            expect(U.get_by_text('Saved. Waiting for admin approval.')).to_be_visible(timeout=T)
            expect(A.get_by_text(re.compile(r'register · card …2B1C · pending'))).to_be_visible(timeout=T)   # appears instantly in admin queue
        step('User submits card -> Admin approval queue updates live', t2)

        def t3():
            tab(U, 'patients'); expect(U.get_by_text(re.compile(r'Card …2B1C · pending'))).to_be_visible(timeout=T)
            A.get_by_role('button', name='Approve').first.click()
            expect(U.get_by_text(re.compile(r'Card …2B1C · active'))).to_be_visible(timeout=T)            # user's screen flips, no refresh
            expect(A.get_by_text('Nothing waiting for approval.')).to_be_visible(timeout=T)
        step('Admin approves -> User card status flips pending -> active live', t3)

        def t4():
            tab(U, 'devices'); tab(A, 'devices')
            expect(U.get_by_text(re.compile(r'Ward A reader: online'))).to_be_visible(timeout=T); expect(A.get_by_text(re.compile(r'Ward A reader · active · online'))).to_be_visible(timeout=T)
            post('/sim/heartbeat', {'deviceId': 'dev_1', 'ageSec': 86})                # last heartbeat 86 s ago, then silence
            expect(U.get_by_text(re.compile(r'Ward A reader: offline'))).to_be_visible(timeout=9000)       # goes offline with NO new data (time-driven)
            expect(A.get_by_text(re.compile(r'Ward A reader · active · offline'))).to_be_visible(timeout=3000)
            expect(U.get_by_text('Troubleshoot')).to_be_visible(timeout=T)
            post('/sim/heartbeat', {'deviceId': 'dev_1'})
            expect(U.get_by_text(re.compile(r'Ward A reader: online'))).to_be_visible(timeout=T); expect(A.get_by_text(re.compile(r'· online'))).to_be_visible(timeout=T)
        step('Device offline/online reflected in both interfaces', t4)

        def t4b():
            post('/sim/heartbeat', {'deviceId': 'dev_1', 'ageSec': 200}); tab(U, 'devices')
            expect(U.get_by_text(re.compile(r'Ward A reader: offline'))).to_be_visible(timeout=9000)
            tab(U, 'patients')
            tab(U, 'scan')
            U.wait_for_function("() => document.body.innerText.includes('No reader is online')", timeout=9000)
            body = U.locator('body').inner_text()
            assert 'No reader is online' in body, f'Offline guidance missing from scan screen: {body!r}'
            start_buttons = U.get_by_role('button', name='Start scan').count()
            assert start_buttons == 0, f'Scan unexpectedly available while reader is offline: {start_buttons}'
            post('/sim/heartbeat', {'deviceId': 'dev_1'})
        step('Scan blocked with guidance while reader is offline', t4b)

        def t5():
            tab(U, 'patients'); expect(U.get_by_text('Live Patient')).to_be_visible(timeout=T)
            ctx_u.set_offline(True); post('/sim/drop', {'as': 'alice'})                        # cut the open streams
            expect(U.get_by_text('Offline', exact=True)).to_be_visible(timeout=4000)
            post('/sim/addPatient', {'owner': 'alice', 'name': 'Missed Update'})              # change happens while user is offline
            U.wait_for_timeout(500); assert U.get_by_text('Missed Update').count() == 0
            ctx_u.set_offline(False)
            expect(U.get_by_text('Live', exact=True)).to_be_visible(timeout=10000)
            expect(U.get_by_text('Missed Update')).to_be_visible(timeout=10000)                 # resynchronised
        step('Offline indicator, then clean resync after reconnect', t5)

        def t6():
            tab(A, 'users'); row = A.get_by_text('alice@clinic.org').locator('xpath=..')
            row.get_by_role('button', name='Suspend').click()
            assert 'Suspend this user?' in A.evaluate('window.__alerts')                    # confirmation step was shown
            expect(U.get_by_text('Sign in to MeditBot')).to_be_visible(timeout=T)              # suspended user is signed out promptly
        step('Admin suspends user -> User signed out immediately', t6)

        def t7():
            U2 = b.new_context(viewport={'width': 390, 'height': 844}).new_page(); U2.goto(f'{BASE}/sync.html?as=alice'); U2.wait_for_timeout(1200)
            expect(U2.get_by_text('waiting for admin approval')).to_be_visible(timeout=T)       # no access until re-approved
            tab(A, 'users'); A.get_by_text('alice@clinic.org').locator('xpath=..').get_by_role('button', name='Approve as user').click()
            U2.reload(); U2.get_by_role('button', name='Open navigation').click()
            expect(U2.get_by_role('tab', name='patients', exact=True)).to_be_visible(timeout=T)
        step('Suspended user is locked out until an admin re-approves', t7)
        b.close()
finally:
    srv.terminate()
print('\nFAILED: ' + ', '.join(fails) if fails else '\nALL SYNC TESTS PASSED'); sys.exit(1 if fails else 0)
