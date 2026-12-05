import { test } from 'node:test';
import assert from 'node:assert/strict';
import schedule from './medicationSchedule.js';

const {
  formatLocalDate,
  isMedicationDue,
  medicationScheduleLabel,
  normalizeScheduledTime,
  normalizeStartDate,
} = schedule;

test('normalizes 12-hour and 24-hour medication times', () => {
  assert.equal(normalizeScheduledTime('13:30'), '13:30');
  assert.equal(normalizeScheduledTime('1:30 PM'), '13:30');
  assert.equal(normalizeScheduledTime('12:05 AM'), '00:05');
  assert.equal(normalizeScheduledTime('12:05 PM'), '12:05');
  assert.equal(normalizeScheduledTime('25:00'), null);
});

test('a medication cannot be recorded before its scheduled local time', () => {
  assert.equal(isMedicationDue('13:30', new Date(2025, 0, 1, 9, 0)), false);
  assert.equal(isMedicationDue('13:30', new Date(2025, 0, 1, 13, 30)), true);
  assert.equal(isMedicationDue('', new Date(2025, 0, 1, 14, 0)), false);
});

test('daily intervals are measured from the medication start date', () => {
  const medication = { schedule: 'Daily', frequency: 2, startDate: '2025-01-01', scheduledTime: '08:00' };
  assert.equal(isMedicationDue(medication, new Date(2025, 0, 1, 8, 0)), true);
  assert.equal(isMedicationDue(medication, new Date(2025, 0, 2, 8, 0)), false);
  assert.equal(isMedicationDue(medication, new Date(2025, 0, 3, 8, 0)), true);
});

test('monthly intervals preserve the anchor day and clamp to month end', () => {
  const medication = { schedule: 'Monthly', frequency: 1, startDate: '2025-01-31', scheduledTime: '08:00' };
  assert.equal(isMedicationDue(medication, new Date(2025, 1, 28, 8, 0)), true);
  assert.equal(isMedicationDue(medication, new Date(2025, 1, 27, 8, 0)), false);
  assert.equal(isMedicationDue(medication, new Date(2025, 2, 31, 8, 0)), true);
});

test('yearly intervals preserve the anchor month and clamp leap dates', () => {
  const medication = { schedule: 'Yearly', frequency: 1, startDate: '2024-02-29', scheduledTime: '08:00' };
  assert.equal(isMedicationDue(medication, new Date(2025, 1, 28, 8, 0)), true);
  assert.equal(isMedicationDue(medication, new Date(2025, 2, 1, 8, 0)), false);
});

test('schedule fields validate and render as interval text', () => {
  assert.equal(normalizeStartDate('2025-02-28'), '2025-02-28');
  assert.equal(normalizeStartDate('2025-02-29'), null);
  assert.equal(formatLocalDate(new Date(2025, 0, 2)), '2025-01-02');
  assert.equal(medicationScheduleLabel({ schedule: 'Monthly', frequency: 2 }), 'Every 2 months');
});

test('all supported intervals are due on their scheduled daily, monthly, and yearly dates', () => {
  for (const frequency of [1, 2, 3, 4, 5]) {
    const daily = { schedule: 'Daily', frequency, startDate: '2025-01-01', scheduledTime: '08:00' };
    assert.equal(isMedicationDue(daily, new Date(2025, 0, 1 + frequency, 8, 0)), true);

    const monthly = { schedule: 'Monthly', frequency, startDate: '2025-01-31', scheduledTime: '08:00' };
    const monthIndex = frequency;
    const lastDay = new Date(2025, monthIndex + 1, 0).getDate();
    assert.equal(isMedicationDue(monthly, new Date(2025, monthIndex, Math.min(31, lastDay), 8, 0)), true);

    const yearly = { schedule: 'Yearly', frequency, startDate: '2020-01-31', scheduledTime: '08:00' };
    assert.equal(isMedicationDue(yearly, new Date(2020 + frequency, 0, 31, 8, 0)), true);
  }
});
