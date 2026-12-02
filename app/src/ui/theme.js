// Calm clinical palette. Text/background pairs are chosen for WCAG AA contrast (>= 4.5:1).
export const C = {
  ink: '#12303A', mute: '#4A6572', faint: '#6B7F8A', line: '#D3E2E1', surface: '#FFFFFF', bg: '#EAF4F3', field: '#FBFEFE',
  ok: '#1B7F5C', okBg: '#DDF3EA', warn: '#8A5300', warnBg: '#FFF1D6', danger: '#B42318', dangerBg: '#FDE8E6',
  info: '#175CD3', infoBg: '#E1EBFC', neutral: '#4A6572', neutralBg: '#E6EEF0',
};
// Two visibly different modes: Care portal (teal) for users, Admin console (navy/blue) for admins.
export const MODES = {
  user:  { key: 'user',  label: 'Care portal',   bar: '#0B4F57', accent: '#0E7C86', accentDark: '#0A5F68', soft: '#DDF1F1' },
  admin: { key: 'admin', label: 'Admin console', bar: '#16365C', accent: '#1F5FBF', accentDark: '#17479A', soft: '#E1EBFC' },
};
export const BP = { tablet: 720, desktop: 1024, wide: 1280 };
export const shadow = { shadowColor: '#12303A', shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 };
export const TONES = { ok: [C.ok, C.okBg], warn: [C.warn, C.warnBg], danger: [C.danger, C.dangerBg], info: [C.info, C.infoBg], neutral: [C.neutral, C.neutralBg] };
export const statusTone = {
  pending: 'warn', approved: 'ok', active: 'ok', confirmed: 'ok', completed: 'ok', rejected: 'danger', inactive: 'neutral', archived: 'neutral',
  revoked: 'danger', suspended: 'danger', failed: 'danger', duplicate: 'danger', rekey_required: 'warn', high: 'danger', medium: 'warn', low: 'info', online: 'ok', offline: 'neutral',
};
