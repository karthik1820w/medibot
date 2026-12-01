"""Component/behaviour tests running the real app code in Chromium (fixtures stand in for Firebase)."""
import pathlib, sys
from playwright.sync_api import sync_playwright
URL = (pathlib.Path(__file__).parent / 'index.html').as_uri(); fails = []
def check(name, cond):
    print(('PASS ' if cond else 'FAIL ') + name); cond or fails.append(name)
TABS_ADMIN = {'approvals', 'users', 'alerts', 'audit'}
with sync_playwright() as p:
    b = p.chromium.launch()
    def page(q):
        pg = b.new_context(viewport={'width': 390, 'height': 844}).new_page(); pg.goto(f'{URL}?{q}'); pg.wait_for_timeout(500); return pg
    tabs = lambda pg: {t.inner_text() for t in pg.get_by_role('tab').all()}
    # role separation in the UI
    u = page('role=user'); ut = tabs(u)
    check('user sees no admin tabs', not (ut & TABS_ADMIN) and {'patients', 'scan', 'devices'} <= ut)
    check('user sees only own patients (data scoping)', u.get_by_text('Priya Nair').count() == 0 and u.get_by_text('Margaret Okafor').count() == 1)
    check('user mode header has no Admin label', u.get_by_text('Admin mode').count() == 0)
    a = page('role=admin'); at = tabs(a)
    check('admin sees admin tabs', TABS_ADMIN <= at)
    check('admin sees all users patients', a.get_by_text('Priya Nair').count() == 1)
    check('admin mode is labelled', a.get_by_text('MeditBot · Admin mode').count() == 1)
    check('live indicator shown', u.get_by_text('Live', exact=True).count() == 1)
    # gates
    check('pending account gets approval message and no tabs', page('role=pending').get_by_text('waiting for admin approval').count() == 1)
    check('unverified email is blocked', page('role=unverified').get_by_text('verify your email').count() >= 1)
    check('admin without MFA is blocked', page('role=admin&nomfa=1').get_by_text('multi-factor').count() == 1)
    check('admin on rooted device is blocked', page('role=admin&rooted=1').get_by_text('rooted or jailbroken').count() == 1)
    check('user on rooted device is not blocked', page('role=user&rooted=1').get_by_role('tab').count() > 0)
    # sign-in errors are generic
    s = page('role=signedout'); s.get_by_placeholder('Email').fill('nobody@x.org'); s.get_by_placeholder('Password').fill('x')
    s.get_by_role('button', name='Sign in').click(); s.wait_for_timeout(500)
    check('sign-in error does not reveal whether account exists', s.get_by_text('Email or password is incorrect').count() == 1 and s.get_by_text('not found').count() == 0)
    # double-tap protection
    u = page('role=user'); u.get_by_placeholder('New patient name').fill('Test Person')
    btn = u.get_by_role('button', name='Add patient'); btn.dblclick(); u.wait_for_timeout(700)
    check('double tap sends one request', sum(c['name'] == 'savePatient' for c in u.evaluate('window.__calls')) == 1)
    # scan: UID received is not "saved"; saving only after confirm
    u = page('role=user'); u.get_by_role('button', name='Scan card').first.click(); u.wait_for_timeout(400); u.get_by_role('button', name='Start scan').click(); u.wait_for_timeout(1700)
    check('UID shown as received, not saved', u.get_by_text('not saved yet').count() == 1)
    check('nothing registered before confirm', not any(c['name'] == 'confirmCardRegistration' for c in u.evaluate('window.__calls')))
    u.get_by_role('button', name='Confirm and save').click(); u.wait_for_timeout(700)
    check('user registration waits for admin approval', u.get_by_text('Waiting for admin approval').count() == 1)
    # duplicate card visibility
    u = page('role=user&dup=1'); u.get_by_role('button', name='Scan card').first.click(); u.wait_for_timeout(400); u.get_by_role('button', name='Start scan').click(); u.wait_for_timeout(1700)
    u.get_by_role('button', name='Confirm and save').click(); u.wait_for_timeout(700)
    check('user: duplicate message hides other patient name', u.get_by_text('This RFID card is already registered.', exact=True).count() == 1)
    a = page('role=admin&dup=1'); a.get_by_role('button', name='Scan card').first.click(); a.wait_for_timeout(400); a.get_by_role('button', name='Start scan').click(); a.wait_for_timeout(1700)
    a.get_by_role('button', name='Confirm and save').click(); a.wait_for_timeout(700)
    check('admin: duplicate message names the patient', a.get_by_text('already registered to Margaret Okafor').count() == 1)
    b.close()
print('\nFAILED:' if fails else '\nALL PASSED', fails or '')
sys.exit(1 if fails else 0)
