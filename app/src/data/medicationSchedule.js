function normalizeScheduledTime(value) {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  const twentyFourHour = input.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (twentyFourHour) return `${twentyFourHour[1]}:${twentyFourHour[2]}`;

  const twelveHour = input.match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i);
  if (!twelveHour) return null;
  const hour = Number(twelveHour[1]) % 12 + (twelveHour[3].toUpperCase() === 'PM' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${twelveHour[2]}`;
}

function normalizeStartDate(value) {
  if (typeof value !== 'string' || !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? value
    : null;
}

function formatLocalDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function medicationScheduleLabel(medication) {
  const schedule = medication?.schedule ?? 'Daily';
  const frequency = Number(medication?.frequency ?? 1);
  const unit = { Daily: 'day', Monthly: 'month', Yearly: 'year' }[schedule];
  if (!unit || !Number.isInteger(frequency) || frequency < 1 || frequency > 5) return 'Schedule not set';
  return `Every ${frequency} ${unit}${frequency === 1 ? '' : 's'}`;
}

function isMedicationDue(medication, now = new Date()) {
  const details = typeof medication === 'string' ? { scheduledTime: medication } : medication;
  const normalized = normalizeScheduledTime(details?.scheduledTime);
  if (!normalized) return false;
  const [hour, minute] = normalized.split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < hour * 60 + minute) return false;

  const schedule = details.schedule ?? 'Daily';
  const frequency = Number(details.frequency ?? 1);
  if (!['Daily', 'Monthly', 'Yearly'].includes(schedule) || !Number.isInteger(frequency) || frequency < 1 || frequency > 5) return false;

  const startDate = normalizeStartDate(details.startDate);
  if (!startDate) return !details.startDate && schedule === 'Daily' && frequency === 1;
  const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
  const todayKey = formatLocalDate(now);
  if (todayKey < startDate) return false;

  if (schedule === 'Daily') {
    const startUtc = Date.UTC(startYear, startMonth - 1, startDay);
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const elapsedDays = Math.floor((todayUtc - startUtc) / 86_400_000);
    return elapsedDays % frequency === 0;
  }

  if (schedule === 'Monthly') {
    const elapsedMonths = (now.getFullYear() - startYear) * 12 + now.getMonth() + 1 - startMonth;
    if (elapsedMonths < 0 || elapsedMonths % frequency !== 0) return false;
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return now.getDate() === Math.min(startDay, lastDay);
  }

  const elapsedYears = now.getFullYear() - startYear;
  if (elapsedYears < 0 || elapsedYears % frequency !== 0 || now.getMonth() + 1 !== startMonth) return false;
  const lastDay = new Date(now.getFullYear(), startMonth, 0).getDate();
  return now.getDate() === Math.min(startDay, lastDay);
}

module.exports = {
  formatLocalDate,
  isMedicationDue,
  medicationScheduleLabel,
  normalizeScheduledTime,
  normalizeStartDate,
};
