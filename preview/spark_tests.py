"""Smoke tests for the Spark-only app using the local Firebase stand-in."""
import sys
from playwright.sync_api import sync_playwright, expect
from h import Server, BASE, ctx


with Server():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        owner_context = ctx(browser)
        owner = owner_context.new_page()
        owner.goto(f'{BASE}/?as=spark-user-1')
        expect(owner.get_by_role('heading', name='My profile')).to_be_visible(timeout=5000)
        expect(owner.get_by_text('No profile yet')).to_be_visible(timeout=5000)
        owner.get_by_role('button', name='Create my profile').click()
        owner.get_by_label('Full name', exact=True).fill('Spark Test Patient')
        owner.get_by_label('Medical condition', exact=True).fill('Test condition')
        owner.get_by_role('button', name='Add medicine').click()
        owner.get_by_label('Medicine 1 name', exact=True).fill('Test medicine')
        owner.get_by_label('Medicine 1 dosage', exact=True).fill('10 mg')
        owner.get_by_label('Notes', exact=True).fill('Private test note')
        owner.get_by_role('button', name='Save profile').click()
        expect(owner.get_by_role('heading', name='Spark Test Patient')).to_be_visible(timeout=5000)
        expect(owner.get_by_text('Test medicine')).to_be_visible(timeout=5000)
        expect(owner.get_by_text('Private test note')).to_be_visible(timeout=5000)
        owner.reload()
        expect(owner.get_by_text('No profile yet')).to_have_count(0, timeout=5000)
        expect(owner.get_by_role('heading', name='My profile')).to_be_visible(timeout=5000)

        other_context = ctx(browser)
        other = other_context.new_page()
        other.goto(f'{BASE}/?as=spark-user-2')
        expect(other.get_by_text('No profile yet')).to_be_visible(timeout=5000)
        other.get_by_role('button', name='Create my profile').click()
        other.get_by_role('button', name='Save profile').click()
        expect(other.get_by_text('Enter your name.')).to_be_visible(timeout=5000)
        browser.close()

print('Spark preview smoke tests passed')
