"""UI behaviour tests: the REAL app code in Chromium against the empty test harness. Data is only ever created by typing into forms."""
import pathlib, re, sys
from playwright.sync_api import sync_playwright, expect
from h import *
step, fails = runner(); T = 4000
USER_MENU = ['My profile', 'Scan card', 'Service requests', 'Devices']
ADMIN_MENU = ['Patients', 'Scan card', 'Approvals', 'Users', 'Devices', 'Security alerts', 'Audit log']
MEDS = [('Test Medicine A', '10 mg', 'Twice daily', 'Test instructions A'), ('Test Medicine B', '5 ml', 'Once daily', '')]
menu = lambda pg: [t.strip() for t in pg.get_by_role('menuitem').all_inner_texts()]
def overflow(pg):   # any control or heading sticking out of the viewport?
    return pg.evaluate("""() => [...document.querySelectorAll('input,textarea,button,[role=button],[role=radio],[role=heading]')]
      .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length""")

with Server():
  with sync_playwright() as p:
    b = p.chromium.launch(); reset()

    def t_no_fake():
        st = state()
        for c in ['patients', 'devices', 'cardRegistrations', 'serviceRequests', 'approvalRequests', 'scanSessions', 'securityAlerts', 'patientCodes']: assert st[c] == {}, f'{c} not empty at start'
        assert set(st['users']) == {'admin', 'user1', 'user2'}
        u = open_as(b, 'user1'); a = open_as(b, 'admin', 1440, 900)
        expect(u.get_by_text('Set up your profile')).to_be_visible(timeout=T); expect(a.get_by_text('No patients yet')).to_be_visible(timeout=T)
        assert u.get_by_label('Search').count() == 0
        nav(u, 'Devices'); expect(u.get_by_text('No reader assigned')).to_be_visible(timeout=T)
        nav(a, 'Approvals'); assert a.get_by_text('Nothing waiting').count() == 2
        nav(a, 'Devices'); expect(a.get_by_text('No readers paired yet')).to_be_visible(timeout=T)
        src = ''.join(f.read_text(errors='ignore') for f in pathlib.Path('../app/src').rglob('*.js'))
        for bad in ['Okafor', 'Reyes', 'Nair', 'Margaret', 'Daniel', 'Priya', 'Ward A', 'clinic.org', 'lorem', 'Lorem']: assert bad not in src, bad
    step('Starts empty: no patients, devices or cards; no fake values in app source', t_no_fake)

    def t_menus():
        u = open_as(b, 'user1', 390, 844)
        box = u.get_by_role('button', name='Open navigation menu').bounding_box(); assert box['x'] < 80 and box['y'] < 80, box   # top-left
        assert u.get_by_role('menuitem').count() == 0                                         # closed on phones
        u.get_by_role('button', name='Open navigation menu').click(); u.wait_for_timeout(350)
        assert menu(u) == USER_MENU, menu(u)
        u.get_by_role('menuitem', name='Devices').click(); u.wait_for_timeout(500)
        expect(u.get_by_role('heading', name='Devices')).to_be_visible(timeout=T); assert u.get_by_role('menuitem').count() == 0   # picking an item closes it
        u.get_by_role('button', name='Open navigation menu').click(); u.wait_for_timeout(350)
        u.get_by_role('button', name='Hide menu').click(); u.wait_for_timeout(400); assert u.get_by_role('menuitem').count() == 0
        u.get_by_role('button', name='Open navigation menu').click(); u.wait_for_timeout(350); u.mouse.click(380, 500); u.wait_for_timeout(400); assert u.get_by_role('menuitem').count() == 0   # tap outside also closes
        a = open_as(b, 'admin', 390, 844); a.get_by_role('button', name='Open navigation menu').click(); a.wait_for_timeout(350)
        assert [m.split('\n')[0] for m in menu(a)] == ADMIN_MENU, menu(a)
    step('Sidebar: top-left button; separate User and Admin menus; slides in on phones', t_menus)

    def t_desktop():
        a = open_as(b, 'admin', 1440, 900); assert a.get_by_role('menuitem').count() == 7 and a.get_by_role('menuitem').first.is_visible()   # docked
        a.get_by_role('button', name='Close navigation menu').click(); a.wait_for_timeout(300); assert a.get_by_role('menuitem').count() == 0
        a.get_by_role('button', name='Open navigation menu').click(); a.wait_for_timeout(300); assert a.get_by_role('menuitem').count() == 7
        u = open_as(b, 'user1', 1440, 900); assert [m.split('\n')[0] for m in menu(u)] == USER_MENU
        assert u.get_by_label('Search').count() == 0
    step('Desktop: sidebar docked, collapsible from the same top-left button', t_desktop)

    def t_register():
        u = open_as(b, 'user1'); register(u, '  Test Patient A ', 'Test condition A', MEDS, 'Test notes A')
        st = state(); p = list(st['patients'].values()); assert len(p) == 1; p = p[0]
        assert p['name'] == 'Test Patient A' and p['condition'] == 'Test condition A' and p['notes'] == 'Test notes A' and p['ownerUserId'] == 'user1'
        assert p['medications'] == [dict(zip(['name', 'dosage', 'frequency', 'instructions'], m)) for m in MEDS], p['medications']
        assert re.fullmatch(r'MB-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}', p['patientCode'])
        for txt in ['Test condition A', 'Test Medicine A', '10 mg · Twice daily', 'Test instructions A', 'Test Medicine B', 'Test notes A', p['patientCode']]: expect(u.get_by_text(txt).first).to_be_visible(timeout=T)
        u.reload(); u.wait_for_timeout(700); nav(u, 'My profile'); expect(u.get_by_text('Test Patient A')).to_be_visible(timeout=T)      # persisted
    step('Profile setup saves exactly what was typed, creates a unique ID, and survives reload', t_register)

    def t_validate():
        n = len(state()['patients']); u = open_as(b, 'user2'); nav(u, 'My profile'); u.get_by_role('button', name='Set up my profile').click()
        u.get_by_role('button', name='Add medicine').click(); u.get_by_label('Medicine 1 dosage', exact=True).fill('5 mg')
        u.get_by_role('button', name='Create profile').click(); u.wait_for_timeout(500)
        expect(u.get_by_text('Enter the patient’s name.')).to_be_visible(timeout=T); expect(u.get_by_text('Enter the medicine name.')).to_be_visible(timeout=T)
        assert len(state()['patients']) == n                                                  # nothing saved
        u.get_by_label('Full name', exact=True).fill('x' * 81); assert len(u.get_by_label('Full name', exact=True).input_value()) == 80   # length-limited
    step('Form validation blocks empty/invalid input; fields are length-limited', t_validate)

    def t_unique_isolated():
        u2 = open_as(b, 'user2'); expect(u2.get_by_text('Set up your profile')).to_be_visible(timeout=T); assert u2.get_by_text('Test Patient').count() == 0
        pid = next(i for i, x in state()['patients'].items() if x['name'] == 'Test Patient A')
        assert rpc('user1', 'savePatient', {'name': 'Test Patient B'})['code'] == 'already-exists'
        created = rpc('admin', 'savePatient', {'ownerUserId': 'user2', 'name': 'User Two', 'condition': '', 'notes': '', 'medications': []})
        codes = [x['patientCode'] for x in state()['patients'].values()]; assert len(set(codes)) == len(codes) == 2
        u2.reload(); expect(u2.get_by_text('User Two')).to_be_visible(timeout=T)
        assert rpc('user2', 'createServiceRequest', {'patientId': pid, 'category': 'other', 'message': 'x'})['code'] == 'not-found'
        assert created['out']['patientId'] != pid
    step('Each account has one isolated profile and patient IDs stay unique', t_unique_isolated)

    def t_privileges():
        u = open_as(b, 'user1'); nav(u, 'My profile'); u.get_by_role('button', name='Open patient Test Patient A').click(); u.wait_for_timeout(500)
        for yes in ['Register card', 'Request service']: assert u.get_by_role('button', name=yes).count() == 1
        assert u.get_by_role('button', name='Edit my profile', exact=True).count() == 1
        for no in ['Edit', 'Archive', 'Deactivate']: assert u.get_by_role('button', name=no, exact=True).count() == 0, no
        pid = next(i for i, x in state()['patients'].items() if x['name'] == 'Test Patient A'); p = state()['patients'][pid]
        own = {'name': p['name'], 'condition': p['condition'], 'notes': p['notes'], 'medications': p['medications'], 'patientId': pid, 'expectedVersion': p['version']}
        assert rpc('user1', 'savePatient', own)['ok'] is True
        other = next(i for i, x in state()['patients'].items() if x['ownerUserId'] == 'user2')
        own['patientId'] = other; own['expectedVersion'] = 1
        assert rpc('user1', 'savePatient', own)['code'] == 'not-found'
        for fn, d in [('archivePatient', {'patientId': pid, 'expectedVersion': 1}), ('decideServiceRequest', {'requestId': 'r1', 'decision': 'approved'}), ('setUserAccess', {'targetUid': 'user2', 'role': 'admin', 'status': 'active'})]:
            assert rpc('user1', fn, d)['code'] == 'permission-denied', fn
        assert state()['patients'][pid]['name'] == 'Test Patient A'
    step('User can edit only their own profile; archive/approve/role changes are refused', t_privileges)

    def t_admin_sees():
        a = open_as(b, 'admin', 1440, 900); nav(a, 'Patients'); expect(a.get_by_text('Owner: user1@test.local').first).to_be_visible(timeout=T)
        a.get_by_role('button', name='Open patient Test Patient A').click(); a.wait_for_timeout(500)
        for txt in ['Test condition A', 'Test Medicine A', 'Test instructions A', 'user1@test.local', 'Test notes A']: expect(a.get_by_text(txt).first).to_be_visible(timeout=T)
        for yes in ['Edit', 'Archive', 'Register card']: assert a.get_by_role('button', name=yes, exact=True).count() == 1, yes
    step('Admin sees each user’s condition, medicines and owner', t_admin_sees)

    def t_conflict():
        pid = next(i for i, x in state()['patients'].items() if x['name'] == 'Test Patient A')
        version_before = state()['patients'][pid]['version']; revisions_before = len(state()['revisions'].get(pid, []))
        pages = []
        for _ in range(2):
            a = open_as(b, 'admin', 1440, 900); nav(a, 'Patients'); a.get_by_role('button', name='Open patient Test Patient A').click(); a.wait_for_timeout(400)
            a.get_by_role('button', name='Edit', exact=True).click(); expect(a.get_by_label('Full name', exact=True)).to_have_value('Test Patient A', timeout=T); pages.append(a)
        a1, a2 = pages
        a1.get_by_label('Medical condition', exact=True).fill('Changed by admin one'); a1.get_by_role('button', name='Save changes').click(); expect(a1.get_by_text('Changed by admin one').first).to_be_visible(timeout=T)
        a2.get_by_label('Notes', exact=True).fill('Changed by admin two'); a2.get_by_role('button', name='Save changes').click()
        expect(a2.get_by_text('This record changed while you were editing')).to_be_visible(timeout=T)
        assert state()['patients'][pid]['notes'] == 'Test notes A'                              # not silently overwritten
        a2.get_by_text('Load latest values').click(); expect(a2.get_by_label('Medical condition', exact=True)).to_have_value('Changed by admin one', timeout=T)
        a2.get_by_label('Notes', exact=True).fill('Changed by admin two'); a2.get_by_role('button', name='Save changes').click(); expect(a2.get_by_text('Changed by admin two').first).to_be_visible(timeout=T)
        st = state(); revs = st['revisions'][pid]; assert st['patients'][pid]['version'] == version_before + 2 and len(revs) == revisions_before + 2
        assert revs[-2]['condition'] == 'Test condition A' and revs[-2]['version'] == version_before and revs[-1]['condition'] == 'Changed by admin one'   # history preserved
    step('Edit conflict is surfaced, never overwritten; every previous version is preserved', t_conflict)

    def t_reauth():
        uid = json.loads(post('/signup', {'email': 'newbie@test.local'}))['uid']
        a = open_as(b, 'admin', 1440, 900); nav(a, 'Users'); post('/sim/expireAuth', {'as': 'admin'})
        a.get_by_role('button', name='Approve newbie@test.local as user').click(); expect(a.get_by_text(re.compile('Confirm it.s you'))).to_be_visible(timeout=T)
        a.get_by_label('Password', exact=True).fill('wrong'); a.get_by_role('button', name='Continue').click(); expect(a.get_by_text(re.compile('password didn.t match'))).to_be_visible(timeout=T)
        assert state()['users'][uid]['status'] == 'pending'
        post('/sim/expireAuth', {'as': 'admin'}); a.get_by_role('button', name='Approve newbie@test.local as user').click()
        a.get_by_label('Password', exact=True).fill('correct horse'); a.get_by_role('button', name='Continue').click(); expect(a.get_by_text('User approved.')).to_be_visible(timeout=T)
        assert state()['users'][uid]['status'] == 'active'
        post('/sim/expireAuth', {'as': 'admin'}); a.get_by_role('button', name='Suspend newbie@test.local').click()
        a.get_by_role('button', name='Suspend', exact=True).click(); expect(a.get_by_text(re.compile('Confirm it.s you'))).to_be_visible(timeout=T)
        a.get_by_role('button', name='Cancel').click(); expect(a.get_by_text('Action cancelled.')).to_be_visible(timeout=T); assert state()['users'][uid]['status'] == 'active'
    step('Sensitive admin actions ask for the password (wrong password and cancel handled)', t_reauth)

    def t_confirm():
        post('/reauth', {'as': 'admin', 'password': 'x'})
        a = open_as(b, 'admin', 1440, 900); nav(a, 'Users'); a.get_by_role('button', name='Suspend user2@test.local').click()
        expect(a.get_by_text('Suspend user2@test.local?')).to_be_visible(timeout=T); a.get_by_role('button', name='Cancel').click(); a.wait_for_timeout(400); assert state()['users']['user2']['status'] == 'active'
        a.get_by_role('button', name='Suspend user2@test.local').click(); a.get_by_role('button', name='Suspend', exact=True).click(); a.wait_for_timeout(700)
        assert state()['users']['user2']['status'] == 'suspended'; post('/call', {'as': 'admin', 'name': 'setUserAccess', 'data': {'targetUid': 'user2', 'role': 'user', 'status': 'active'}})
    step('Destructive actions need an in-app confirmation (cancel changes nothing)', t_confirm)

    def t_auth_screens():
        pg = ctx(b).new_page(); pg.goto(BASE); pg.wait_for_timeout(600); expect(pg.get_by_role('heading', name='Sign in to MeditBot')).to_be_visible(timeout=T)
        pg.get_by_label('Email', exact=True).fill('nobody@test.local'); pg.get_by_label('Password', exact=True).fill('whatever'); pg.get_by_role('button', name='Sign in', exact=True).click()
        expect(pg.get_by_text('Email or password is incorrect')).to_be_visible(timeout=T); assert pg.get_by_text(re.compile('not found|no account|does not exist', re.I)).count() == 0
        pg.get_by_role('button', name='Create an account').click(); pg.get_by_label('Email', exact=True).fill('fresh@test.local'); pg.get_by_label('Password', exact=True).fill('short')
        pg.get_by_label('Confirm password', exact=True).fill('short'); pg.get_by_role('button', name='Create account').click(); expect(pg.get_by_text('at least 12 characters', exact=False).first).to_be_visible(timeout=T)
        pg.get_by_label('Password', exact=True).fill('a-long-enough-pass'); pg.get_by_label('Confirm password', exact=True).fill('different-long-pass'); pg.get_by_role('button', name='Create account').click(); expect(pg.get_by_text('don’t match')).to_be_visible(timeout=T)
        pg.get_by_label('Confirm password', exact=True).fill('a-long-enough-pass'); pg.get_by_role('button', name='Create account').click(); expect(pg.get_by_role('heading', name='Verify your email')).to_be_visible(timeout=T)
        assert any(u['email'] == 'fresh@test.local' and u['status'] == 'pending' for u in state()['users'].values())
        pg2 = ctx(b).new_page(); pg2.goto(BASE); pg2.wait_for_timeout(500); pg2.get_by_label('Email', exact=True).fill('user1@test.local'); pg2.get_by_label('Password', exact=True).fill('x'); pg2.get_by_role('button', name='Sign in', exact=True).click()
        expect(pg2.get_by_role('heading', name='My profile')).to_be_visible(timeout=T)
    step('Sign-in is generic on failure; sign-up validates; new accounts start pending', t_auth_screens)

    def t_gates():
        uid = json.loads(post('/signup', {'email': 'gate@test.local'}))['uid']
        expect(open_as(b, uid).get_by_role('heading', name='Waiting for approval')).to_be_visible(timeout=T)
        expect(open_as(b, 'user1', q='unverified=1').get_by_role('heading', name='Verify your email')).to_be_visible(timeout=T)
        expect(open_as(b, 'admin', q='nomfa=1').get_by_role('heading', name='Set up multi-factor sign-in')).to_be_visible(timeout=T)
        expect(open_as(b, 'admin', q='rooted=1').get_by_role('heading', name='Admin access blocked')).to_be_visible(timeout=T)
        expect(open_as(b, 'user1', q='rooted=1').get_by_role('heading', name='My profile')).to_be_visible(timeout=T)
    step('Access gates: pending, unverified email, admin without MFA, admin on rooted device', t_gates)

    def t_responsive():
        for who in ['user1', 'admin']:
            for w, h in [(360, 740), (390, 844), (768, 1024), (1024, 768), (1440, 900)]:
                pg = open_as(b, who, w, h); assert overflow(pg) == 0, f'{who} patients {w}px'
                nav(pg, 'My profile' if who == 'user1' else 'Patients')
                if who == 'user1':
                    if pg.get_by_role('button', name='Set up my profile').count(): pg.get_by_role('button', name='Set up my profile').click()
                    else:
                        pg.get_by_role('button', name=re.compile('^Open patient')).click(); pg.get_by_role('button', name='Edit my profile').click()
                if who == 'admin': pg.get_by_role('button', name='Add patient', exact=True).click(); pg.wait_for_timeout(300)
                pg.get_by_role('button', name='Add medicine').click(); assert overflow(pg) == 0, f'{who} form {w}px'
        a = open_as(b, 'admin', 1440, 900); nav(a, 'Patients'); xs = {round(x['x']) for x in [a.get_by_role('button', name=re.compile('^Open patient')).nth(i).bounding_box() for i in range(2)]}
        assert len(xs) == 2, 'two patients should sit in two columns on desktop'
        u = open_as(b, 'user1', 390, 844); nav(u, 'My profile'); assert u.get_by_role('button', name=re.compile('^Open patient')).count() == 1
    step('Responsive: no horizontal overflow from 360px to 1440px; profile stays singular', t_responsive)

    def t_a11y():
        u = open_as(b, 'user1'); nav(u, 'My profile'); u.get_by_role('button', name=re.compile('^Open patient')).click(); u.get_by_role('button', name='Edit my profile').click(); u.get_by_role('button', name='Add medicine').click()
        assert u.evaluate("document.querySelectorAll('input:not([aria-label]),textarea:not([aria-label])').length") == 0
        assert u.evaluate("[...document.querySelectorAll('button,[role=button]')].filter(e => !(e.getAttribute('aria-label') || e.innerText || '').trim()).length") == 0
    step('Accessibility: every input is labelled and every button has a name', t_a11y)

    def t_no_denied():
        for who in ['user1', 'admin']:
            pg = open_as(b, who, 1440, 900)
            for item in (USER_MENU if who == 'user1' else ADMIN_MENU): nav(pg, item); pg.wait_for_timeout(250)
            assert pg.evaluate('window.__denied') == [], (who, pg.evaluate('window.__denied'))
    step('Every query the app makes is allowed by the access rules (no denied listeners)', t_no_denied)
    b.close()
print('\nFAILED: ' + '; '.join(fails) if fails else '\nALL UI TESTS PASSED'); sys.exit(1 if fails else 0)
