"""Real-time tests: User (phone), Admin (desktop) and a second User run side by side against one live store.
Every change is made through the real screens; the other clients must update with NO reload."""
import re, sys
from playwright.sync_api import sync_playwright, expect
from h import *
step, fails = runner(); T = 3500   # propagation budget in ms
MEDS = [('Test Medicine A', '10 mg', 'Twice daily', 'Test instructions A')]
with Server():
  with sync_playwright() as p:
    b = p.chromium.launch(); reset()
    U1 = open_as(b, 'user1', 390, 844); A = open_as(b, 'admin', 1440, 900); U2 = open_as(b, 'user2', 390, 844)
    code = {}

    def s1():
        nav(A, 'Patients'); nav(U1, 'My profile'); register(U1, 'Test Patient A', 'Test condition A', MEDS, 'Test notes A')
        expect(A.get_by_role('button', name='Open patient Test Patient A')).to_be_visible(timeout=T)                 # appears on admin screen live
        expect(A.get_by_text('Test condition A').first).to_be_visible(timeout=T); expect(A.get_by_text('Owner: user1@test.local')).to_be_visible(timeout=T)
        nav(U2, 'My profile'); expect(U2.get_by_text('Set up your profile')).to_be_visible(timeout=T); assert U2.get_by_text('Test Patient A').count() == 0
        code['a'] = next(x['patientCode'] for x in state()['patients'].values())
    step('User creates a profile -> Admin sees it instantly; another account sees nothing', s1)

    def s2():
        nav(A, 'Devices'); A.get_by_label('Reader name', exact=True).fill('Test reader'); A.get_by_role('button', name='Create pairing code').click()
        c = re.search(r'single use\): ?([0-9A-F]+)|:\s*([0-9A-F]{10})', A.get_by_text(re.compile('Enter this code')).inner_text()); pc = c.group(1) or c.group(2)
        post('/sim/pair', {'code': pc})                                                                              # the ESP32 pairs with the admin's code
        expect(A.get_by_text('Test reader').first).to_be_visible(timeout=T); expect(A.get_by_text('Online', exact=True)).to_be_visible(timeout=T)
        nav(U1, 'Devices'); expect(U1.get_by_text('No reader assigned')).to_be_visible(timeout=T)                    # not assigned yet
        A.get_by_role('radio', name='user1@test.local').click()
        expect(U1.get_by_text('Test reader')).to_be_visible(timeout=T); expect(U1.get_by_text('Online', exact=True)).to_be_visible(timeout=T)
        nav(U2, 'Devices'); expect(U2.get_by_text('No reader assigned')).to_be_visible(timeout=T)
    step('Admin pairs + assigns a reader -> the assigned user sees it live, the other user does not', s2)

    def s3():
        nav(U1, 'Scan card'); U1.get_by_role('radio', name=re.compile('Test Patient A')).click(); U1.get_by_role('button', name='Start scan').click()
        expect(U1.get_by_text('Hold the card to the reader')).to_be_visible(timeout=T)
        dev = next(iter(state()['devices'])); post('/sim/uid', {'deviceId': dev, 'uid': '04:a3:2b:1c'})
        expect(U1.get_by_text('04A32B1C')).to_be_visible(timeout=T); expect(U1.get_by_text('(not saved yet)')).to_be_visible(timeout=T)
        assert state()['cardRegistrations'] == {}                                                                    # UID received is NOT a saved registration
        nav(A, 'Approvals'); assert A.get_by_text('Nothing waiting').count() == 2
        U1.get_by_role('button', name='Confirm and save').click(); expect(U1.get_by_text('Card saved. It will work once an admin approves it.')).to_be_visible(timeout=T)
        nav(A, 'Patients'); A.get_by_role('menuitem', name=re.compile('^Approvals 1 waiting')).wait_for(timeout=T)   # live badge in the admin sidebar
        nav(U1, 'My profile'); U1.get_by_role('button', name='Open patient Test Patient A').click(); expect(U1.get_by_text('pending', exact=True)).to_be_visible(timeout=T)
        nav(A, 'Approvals'); expect(A.get_by_text('Test Patient A (' + code['a'] + ')')).to_be_visible(timeout=T)
        A.get_by_role('button', name='Approve card …2B1C').click()
        expect(U1.get_by_text('active', exact=True)).to_be_visible(timeout=T)                                        # user's screen flips live
        expect(A.get_by_role('menuitem', name=re.compile('^Approvals$'))).to_be_visible(timeout=T)                  # badge gone
    step('Scan -> confirm -> Admin queue + badge update live -> Approve flips the user’s card to active', s3)

    def s4():
        nav(U1, 'Service requests'); U1.get_by_role('radio', name='Test Patient A').click(); U1.get_by_role('radio', name='Prescription change').click()
        U1.get_by_label('Message', exact=True).fill('Test request message'); U1.get_by_role('button', name='Send request').click()
        expect(U1.get_by_text('Test request message')).to_be_visible(timeout=T)
        nav(A, 'Patients'); A.get_by_role('menuitem', name=re.compile('^Approvals 1 waiting')).wait_for(timeout=T)
        nav(A, 'Approvals'); expect(A.get_by_text('Test request message')).to_be_visible(timeout=T); expect(A.get_by_text(re.compile('from user1@test.local'))).to_be_visible(timeout=T)
        A.get_by_role('button', name='Reject request Prescription change').click()
        expect(U1.get_by_text('rejected', exact=True)).to_be_visible(timeout=T); expect(U1.get_by_text('pending', exact=True)).to_have_count(0, timeout=T)
        assert state()['serviceRequests'][next(iter(state()['serviceRequests']))]['status'] == 'rejected'
    step('User sends a service request -> Admin sees it live -> rejection reaches the user instantly', s4)

    def s5():
        dev = next(iter(state()['devices'])); nav(U1, 'Devices'); nav(A, 'Devices'); post('/sim/heartbeat', {'deviceId': dev, 'ageSec': 86})
        expect(U1.get_by_text('Offline', exact=True)).to_be_visible(timeout=9000); expect(A.get_by_text('Offline', exact=True)).to_be_visible(timeout=3000)   # silent reader -> offline in both, no new data needed
        expect(U1.get_by_text('Troubleshooting')).to_be_visible(timeout=T)
        nav(U1, 'Scan card'); expect(U1.get_by_text('No reader is online')).to_be_visible(timeout=T)
        post('/sim/heartbeat', {'deviceId': dev}); expect(U1.get_by_text('Test reader · online')).to_be_visible(timeout=T)
    step('Reader goes silent -> both interfaces show offline, scanning is blocked, recovery is live', s5)

    def s6():
        nav(U1, 'My profile'); expect(U1.get_by_text('Live', exact=True)).to_be_visible(timeout=T)
        U1.context.set_offline(True); post('/sim/drop', {'as': 'user1'}); expect(U1.get_by_text('Offline', exact=True)).to_be_visible(timeout=5000)
        nav(A, 'Patients'); A.get_by_role('button', name='Open patient Test Patient A').click(); A.get_by_role('button', name='Edit', exact=True).click()
        A.get_by_label('Medical condition', exact=True).fill('Offline update'); A.get_by_role('button', name='Save changes').click()  # admin updates the existing profile
        U1.wait_for_timeout(600); assert U1.get_by_text('Offline update').count() == 0
        U1.context.set_offline(False); expect(U1.get_by_text('Live', exact=True)).to_be_visible(timeout=12000); expect(U1.get_by_text('Offline update').first).to_be_visible(timeout=12000)
    step('Connection lost -> Offline badge -> after reconnect the missed update appears', s6)

    def s7():
        nav(A, 'Security alerts'); post('/sim/alert', {'kind': 'replay_detected', 'deviceId': 'dev_x'}); expect(A.get_by_text('replay detected')).to_be_visible(timeout=T)
        nav(A, 'Audit log'); expect(A.get_by_text('patient created').first).to_be_visible(timeout=T); expect(A.get_by_text('card registered')).to_be_visible(timeout=T); expect(A.get_by_text('service request decided')).to_be_visible(timeout=T)
        for secret in ['Test Patient A', 'Test condition A', 'Test Medicine A', 'Test notes A', 'Test request message']: assert A.get_by_text(secret).count() == 0, f'{secret} leaked into audit log'
    step('Security alerts arrive live; audit log records actions but never patient details', s7)

    def s8():
        assert U1.evaluate('window.__denied') == [], U1.evaluate('window.__denied')   # up to here user1 never asked for anything it was not allowed to read
        before = {k: v['name'] for k, v in state()['patients'].items()}
        nav(A, 'Users'); A.get_by_role('button', name='Suspend user1@test.local').click(); A.get_by_role('button', name='Suspend', exact=True).click()
        expect(U1.get_by_role('heading', name='Sign in to MeditBot')).to_be_visible(timeout=T)                         # signed out promptly
        assert {k: v['name'] for k, v in state()['patients'].items()} == before                                       # nothing lost
        A.get_by_role('button', name='Approve user1@test.local as user').click()
        U1.get_by_label('Email', exact=True).fill('user1@test.local'); U1.get_by_label('Password', exact=True).fill('x'); U1.get_by_role('button', name='Sign in', exact=True).click()
        expect(U1.get_by_role('button', name='Open patient Test Patient A')).to_be_visible(timeout=T)                  # their records are still there
    step('Suspension signs the user out at once; their patient records are preserved on return', s8)

    def s9():
        uid = json.loads(post('/signup', {'email': 'newcomer@test.local'}))['uid']; N = open_as(b, uid, 390, 844)
        expect(N.get_by_role('heading', name='Waiting for approval')).to_be_visible(timeout=T)
        nav(A, 'Users'); expect(A.get_by_text('newcomer@test.local')).to_be_visible(timeout=T)                          # new account appears live for the admin
        A.get_by_role('button', name='Approve newcomer@test.local as user').click(); N.get_by_role('button', name='Check again').click()
        expect(N.get_by_role('heading', name='My profile')).to_be_visible(timeout=T); expect(N.get_by_text('Set up your profile')).to_be_visible(timeout=T)
    step('New account waits for approval -> appears live for Admin -> works after approval', s9)

    def s10():
        for name, pg in [('user2', U2), ('admin', A)]: assert pg.evaluate('window.__denied') == [], (name, pg.evaluate('window.__denied'))
        st = state(); assert len(st['patients']) == 1 and all(x['archived'] is False for x in st['patients'].values())
        assert rpc('user1', 'savePatient', {'name': 'Another profile'})['code'] == 'already-exists'
        assert not any(k in ('user2',) for k in [x['ownerUserId'] for x in st['patients'].values()])
    step('No client ever asked for data it is not allowed to read; no records were lost', s10)
    b.close()
print('\nFAILED: ' + '; '.join(fails) if fails else '\nALL REAL-TIME TESTS PASSED'); sys.exit(1 if fails else 0)
