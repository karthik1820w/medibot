"""Screenshots of both interfaces at phone and desktop sizes. Data is typed into the real forms by this script (clearly labelled test inputs)."""
import pathlib, re
from playwright.sync_api import sync_playwright, expect
from h import *
OUT = HERE.parent / 'screenshots'; OUT.mkdir(exist_ok=True)
MEDS = [('Test Medicine A', '10 mg', 'Twice daily', 'Test instructions A'), ('Test Medicine B', '5 ml', 'Once daily', 'Test instructions B')]
def shot(pg, name, w=None, h=None):
    pg.wait_for_timeout(450); pg.screenshot(path=str(OUT / f'{name}.png'))
with Server():
  with sync_playwright() as p:
    b = p.chromium.launch(); reset()
    # sign-in (signed out)
    for tag, w, h in [('phone', 390, 844), ('desktop', 1440, 900)]:
        c = ctx(b, w, h); pg = c.new_page(); pg.goto(BASE); pg.wait_for_timeout(600); shot(pg, f'{tag}_00_sign_in')
    U = open_as(b, 'user1', 390, 844); A = open_as(b, 'admin', 1440, 900); UD = open_as(b, 'user1', 1440, 900); AP = open_as(b, 'admin', 390, 844)
    shot(U, 'phone_user_01_empty')
    U.get_by_role('button', name='Open navigation menu').click(); U.wait_for_timeout(400); shot(U, 'phone_user_02_menu_open'); U.get_by_role('button', name='Hide menu').click(); U.wait_for_timeout(400)
    # register: filled form (tall viewport so the whole form shows), then save
    U.set_viewport_size({'width': 390, 'height': 1500}); nav(U, 'Register patient')
    U.get_by_label('Full name', exact=True).fill('Test Patient A'); U.get_by_label('Medical condition', exact=True).fill('Test condition A')
    for i, m in enumerate(MEDS, 1):
        U.get_by_role('button', name='Add medicine').click()
        for lab, v in zip(['name', 'dosage', 'frequency', 'instructions'], m): U.get_by_label(f'Medicine {i} {lab}', exact=True).fill(v)
    U.get_by_label('Notes', exact=True).fill('Test notes A'); shot(U, 'phone_user_03_register_form'); U.get_by_role('button', name='Save patient').click()
    U.get_by_text(re.compile(r'^Patient ID MB-')).first.wait_for(timeout=5000); U.set_viewport_size({'width': 390, 'height': 1100}); shot(U, 'phone_user_04_patient_detail'); U.set_viewport_size({'width': 390, 'height': 844})
    register(U, 'Test Patient B', 'Test condition B', [MEDS[0]]); register(UD, 'Test Patient C', 'Test condition C', [MEDS[1]], 'Test notes C')
    nav(U, 'My patients'); shot(U, 'phone_user_05_patients')
    nav(UD, 'My patients'); shot(UD, 'desktop_user_01_patients'); UD.get_by_role('button', name='Open patient Test Patient A').click(); UD.wait_for_timeout(500); shot(UD, 'desktop_user_02_patient_detail')
    nav(UD, 'Register patient'); UD.get_by_label('Full name', exact=True).fill('Test Patient D'); UD.get_by_role('button', name='Add medicine').click(); UD.get_by_label('Medicine 1 name', exact=True).fill('Test Medicine C'); UD.get_by_role('button', name='Save patient').click(); UD.get_by_text(re.compile(r'^Patient ID MB-')).first.wait_for(timeout=5000)
    UD.set_viewport_size({'width': 1440, 'height': 1250}); nav(UD, 'Register patient'); UD.get_by_role('button', name='Add medicine').click(); UD.get_by_label('Medicine 1 dosage', exact=True).fill('5 mg'); UD.get_by_role('button', name='Save patient').click(); UD.wait_for_timeout(500); shot(UD, 'desktop_user_03_register_validation'); UD.set_viewport_size({'width': 1440, 'height': 900})
    # reader: admin pairs, assigns
    nav(A, 'Devices'); A.get_by_label('Reader name', exact=True).fill('Test reader'); A.get_by_role('button', name='Create pairing code').click(); A.get_by_text(re.compile('Enter this code')).wait_for(timeout=4000); shot(A, 'desktop_admin_06_devices_pairing_code')
    pc = re.search(r':\s*([0-9A-F]{10})', A.get_by_text(re.compile('Enter this code')).inner_text()).group(1); post('/sim/pair', {'code': pc}); A.wait_for_timeout(500); A.get_by_role('radio', name='user1@test.local').click(); A.wait_for_timeout(600)
    nav(U, 'Devices'); shot(U, 'phone_user_10_devices'); shot(A, 'desktop_admin_07_devices')
    # scan flow
    nav(U, 'Scan card'); U.get_by_role('radio', name=re.compile('Test Patient A')).click(); U.get_by_role('button', name='Start scan').click(); U.get_by_text('Hold the card').wait_for(timeout=4000); shot(U, 'phone_user_06_scan_waiting')
    post('/sim/uid', {'deviceId': next(iter(state()['devices'])), 'uid': '04:a3:2b:1c'}); U.get_by_text('(not saved yet)').wait_for(timeout=4000); shot(U, 'phone_user_07_scan_uid_received')
    U.get_by_role('button', name='Confirm and save').click(); U.get_by_text('Card saved.').wait_for(timeout=4000); shot(U, 'phone_user_08_scan_saved')
    # service request
    nav(U, 'Service requests'); U.get_by_role('radio', name='Test Patient A').click(); U.get_by_role('radio', name='Prescription change').click(); U.get_by_label('Message', exact=True).fill('Test request message'); U.get_by_role('button', name='Send request').click(); U.get_by_text('Request sent').wait_for(timeout=4000); shot(U, 'phone_user_09_service_requests')
    # admin
    nav(A, 'Patients'); A.wait_for_timeout(500); shot(A, 'desktop_admin_01_patients')
    A.get_by_role('button', name='Open patient Test Patient A').click(); A.wait_for_timeout(600); shot(A, 'desktop_admin_02_patient_detail')
    A.get_by_role('button', name='Edit', exact=True).click(); A.wait_for_timeout(600); shot(A, 'desktop_admin_03_edit_patient')
    post('/signup', {'email': 'newcomer@test.local'})
    nav(A, 'Approvals'); A.get_by_text('Test request message').wait_for(timeout=4000); shot(A, 'desktop_admin_04_approvals')
    nav(A, 'Users'); A.get_by_text('newcomer@test.local').wait_for(timeout=4000); shot(A, 'desktop_admin_05_users')
    post('/sim/alert', {'kind': 'replay_detected', 'deviceId': 'dev_x'}); post('/sim/alert', {'kind': 'bad_signature', 'deviceId': 'dev_x'}); post('/sim/alert', {'kind': 'stale_message', 'severity': 'medium', 'deviceId': 'dev_y'})
    nav(A, 'Security alerts'); shot(A, 'desktop_admin_08_alerts'); nav(A, 'Audit log'); shot(A, 'desktop_admin_09_audit')
    AP.get_by_role('button', name='Open navigation menu').click(); AP.wait_for_timeout(400); shot(AP, 'phone_admin_01_menu_open'); AP.get_by_role('menuitem', name=re.compile('^Approvals')).click(); AP.wait_for_timeout(700); shot(AP, 'phone_admin_02_approvals')
    nav(AP, 'Patients'); shot(AP, 'phone_admin_03_patients')
    b.close()
# contact sheets
from PIL import Image
def sheet(names, out, h=760):
    ims = [Image.open(OUT / f'{n}.png') for n in names]; ims = [i.resize((int(i.width * h / i.height), h)) for i in ims]
    W = Image.new('RGB', (sum(i.width for i in ims) + 12 * (len(ims) + 1), h + 24), '#D9E2E0'); x = 12
    for i in ims: W.paste(i, (x, 12)); x += i.width + 12
    W.save(OUT / out)
def grid(names, out, w=700):
    ims = [Image.open(OUT / f'{n}.png') for n in names]; ims = [i.resize((w, int(i.height * w / i.width))) for i in ims]; hh = max(i.height for i in ims)
    W = Image.new('RGB', (2 * w + 36, 2 * hh + 36), '#D9E2E0')
    for k, i in enumerate(ims): W.paste(i, (12 + (k % 2) * (w + 12), 12 + (k // 2) * (hh + 12)))
    W.save(OUT / out)
sheet(['phone_user_02_menu_open', 'phone_user_05_patients', 'phone_user_04_patient_detail', 'phone_user_07_scan_uid_received', 'phone_user_09_service_requests'], 'SHEET_phone_user.png')
sheet(['phone_admin_01_menu_open', 'phone_admin_02_approvals', 'phone_admin_03_patients', 'phone_00_sign_in'], 'SHEET_phone_admin.png')
grid(['desktop_admin_01_patients', 'desktop_admin_02_patient_detail', 'desktop_admin_04_approvals', 'desktop_admin_07_devices'], 'SHEET_desktop_admin.png')
grid(['desktop_user_01_patients', 'desktop_user_02_patient_detail', 'desktop_user_03_register_validation', 'desktop_00_sign_in'], 'SHEET_desktop_user.png')
print(sorted(p.name for p in OUT.glob('*.png')))
