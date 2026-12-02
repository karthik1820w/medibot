import pathlib
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).parent; URL = (ROOT / 'index.html').as_uri(); OUT = ROOT.parent / 'screenshots'
def tab(pg, name):
    target = pg.get_by_role('tab', name=name, exact=True)
    if not target.count(): pg.get_by_role('button', name='Open navigation').click()
    pg.get_by_role('tab', name=name, exact=True).click(); pg.wait_for_timeout(250)
with sync_playwright() as p:
    b = p.chromium.launch()
    def page(q):
        pg = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2).new_page()
        pg.goto(f'{URL}?{q}'); pg.wait_for_timeout(500); return pg
    s = lambda pg, n: pg.screenshot(path=str(OUT / f'{n}.png'))
    pg = page('role=signedout'); s(pg, '00_sign_in')
    # ---- User (caregiver) ----
    pg = page('role=user'); s(pg, 'user_1_patients')
    pg.get_by_role('button', name='Scan / register card').first.click(); pg.wait_for_timeout(400); pg.get_by_role('button', name='Start scan').click(); pg.wait_for_timeout(800); s(pg, 'user_2_scan_waiting')
    pg.wait_for_timeout(700); s(pg, 'user_3_scan_uid_received_not_saved')
    pg.get_by_role('button', name='Confirm and save').click(); pg.wait_for_timeout(700); s(pg, 'user_4_scan_confirmed_pending_approval')
    tab(pg, 'devices'); s(pg, 'user_5_devices')
    pg = page('role=user&dup=1'); pg.get_by_role('button', name='Scan / register card').first.click(); pg.wait_for_timeout(400); pg.get_by_role('button', name='Start scan').click(); pg.wait_for_timeout(1500)
    pg.get_by_role('button', name='Confirm and save').click(); pg.wait_for_timeout(700); s(pg, 'user_6_duplicate_card')
    pg = page('role=pending'); s(pg, 'user_7_awaiting_approval')
    # ---- Admin ----
    pg = page('role=admin'); s(pg, 'admin_1_patients_all_users')
    for t in ['approvals', 'users', 'devices', 'alerts', 'audit']:
        tab(pg, t); s(pg, f'admin_{["approvals","users","devices","alerts","audit"].index(t)+2}_{t}')
    pg = page('role=admin&dup=1'); pg.get_by_role('button', name='Scan / register card').first.click(); pg.wait_for_timeout(400); pg.get_by_role('button', name='Start scan').click(); pg.wait_for_timeout(1500)
    pg.get_by_role('button', name='Confirm and save').click(); pg.wait_for_timeout(700); s(pg, 'admin_7_duplicate_shows_name')
    pg = page('role=admin&nomfa=1'); s(pg, 'admin_8_mfa_required')
    b.close()
print(sorted(x.name for x in OUT.glob('*.png')))
