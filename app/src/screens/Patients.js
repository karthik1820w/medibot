import React, { useEffect, useRef, useState } from 'react';
import DateTimePicker from '@react-native-community/datetimepicker';
import { View, Pressable, ScrollView, Platform, useWindowDimensions } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useDoc, patientsQuery, cardsQuery, serviceRequestsQuery, medicationIntakesQuery, useUsersMap, fmt, byName, byNewest, useTick } from '../data/live';
import { formatLocalDate, isMedicationDue, medicationScheduleLabel, normalizeScheduledTime, normalizeStartDate } from '../data/medicationSchedule';
import { explain } from '../data/errors';
import { Card, Txt, Button, Field, Badge, Empty, Banner, KV, PageTitle, Section, Chip } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';
import { C, BP } from '../ui/theme';

export const CATEGORY = { medication_refill: 'Medication refill', prescription_change: 'Prescription change', device_support: 'Device support', other: 'Other' };

const SCHEDULES = ['Daily', 'Monthly', 'Yearly'];
const FREQUENCIES = [1, 2, 3, 4, 5];

function WheelSelector({ label, value, options, onChange, mode }) {
  const wheel = useRef(null);
  const itemHeight = 40;
  const index = Math.max(0, options.indexOf(value));
  useEffect(() => {
    wheel.current?.scrollTo({ y: index * itemHeight, animated: false });
  }, [index]);
  const move = (delta) => onChange(options[(index + delta + options.length) % options.length]);
  const updateFromScroll = (offset) => {
    const selected = Math.max(0, Math.min(options.length - 1, Math.round(offset / itemHeight)));
    if (selected !== index) onChange(options[selected]);
  };
  return (
    <View style={{ flex: 1, minWidth: 130 }}>
      <Txt v="label">{label}</Txt>
      <View style={{ height: 120, overflow: 'hidden', borderWidth: 1, borderColor: C.line, borderRadius: 10, backgroundColor: C.field }}>
        <ScrollView
          ref={wheel}
          snapToInterval={itemHeight}
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onMomentumScrollEnd={(event) => updateFromScroll(event.nativeEvent.contentOffset.y)}
          onScrollEndDrag={(event) => updateFromScroll(event.nativeEvent.contentOffset.y)}
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ min: 1, max: options.length, now: index + 1, text: String(value) }}
          accessibilityActions={[{ name: 'increment', label: `Next ${label.toLowerCase()}` }, { name: 'decrement', label: `Previous ${label.toLowerCase()}` }]}
          onAccessibilityAction={(event) => move(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
        >
          <View style={{ paddingVertical: 40 }}>
            {options.map((option, optionIndex) => (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityState={{ checked: option === value }}
                accessibilityLabel={`${label}: ${option}`}
                onPress={() => onChange(option)}
                style={{ height: itemHeight, alignItems: 'center', justifyContent: 'center', opacity: Math.abs(optionIndex - index) > 1 ? 0.55 : 1 }}>
                <Txt v={option === value ? 'h3' : 'body'} style={{ color: option === value ? mode.accentDark : C.mute }}>{option}</Txt>
              </Pressable>))}
          </View>
        </ScrollView>
        <View pointerEvents="none" style={{ position: 'absolute', top: 40, left: 6, right: 6, height: 40, borderTopWidth: 1, borderBottomWidth: 1, borderColor: mode.accent, borderRadius: 6 }} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Previous ${label.toLowerCase()}`} onPress={() => move(-1)}><Txt v="small">Previous</Txt></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Next ${label.toLowerCase()}`} onPress={() => move(1)}><Txt v="small">Next</Txt></Pressable>
      </View>
    </View>);
}

function dateFromLocalDate(value) {
  const normalized = normalizeStartDate(value);
  if (!normalized) return new Date();
  const [year, month, day] = normalized.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateFromTime(value) {
  const normalized = normalizeScheduledTime(value);
  if (!normalized) return new Date();
  const [hour, minute] = normalized.split(':').map(Number);
  return new Date(2000, 0, 1, hour, minute);
}

function displayTime(value) {
  const normalized = normalizeScheduledTime(value);
  if (!normalized) return 'Select a time';
  return dateFromTime(normalized).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function legacyStartDate(patient) {
  return typeof patient.createdAt === 'number' ? formatLocalDate(new Date(patient.createdAt)) : formatLocalDate();
}

function PatientCard({ p, T, admin, owners, onOpen }) {
  const meds = p.medications?.length ?? 0;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open patient ${p.name}`} onPress={onOpen} style={({ hovered }) => ({ opacity: hovered ? 0.95 : 1 })}>
      <Card style={{ minHeight: 150 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <Txt v="h2" style={{ flexShrink: 1 }}>{p.name}</Txt>
          {p.archived ? <Badge text="Archived" status="archived" /> : null}
        </View>
        <Txt v="small" style={{ marginTop: 2, fontWeight: '700', color: T.accentDark }}>{p.patientCode}</Txt>
        <Txt numberOfLines={2} style={{ marginTop: 10, color: p.condition ? C.ink : C.faint }}>{p.condition || 'No condition recorded'}</Txt>
        <Txt v="small" style={{ marginTop: 10 }}>{meds === 1 ? '1 medicine' : `${meds} medicines`}{admin ? ` · Owner: ${owners[p.ownerUserId]?.email ?? 'unknown'}` : ''}</Txt>
      </Card>
    </Pressable>);
}

export function PatientsScreen({ me, T, go }) {
  const { width } = useWindowDimensions(); const cols = width >= BP.wide ? 3 : width >= BP.tablet ? 2 : 1;
  const admin = me.role === 'admin';
  const { docs: allDocs, loading, error } = useQuery(() => patientsQuery(me.uid, me.role), [me.uid, me.role]);
  // A patient account represents one person. Keep the user view singular even if old data contains duplicates.
  const docs = admin ? allDocs : allDocs.slice(0, 1);
  const owners = useUsersMap(admin);
  const [q, setQ] = useState(''); const [showArchived, setShowArchived] = useState(false);
  const needle = q.trim().toLowerCase();
  const list = docs.filter((p) => !!p.archived === showArchived)
    .filter((p) => !needle || [p.name, p.patientCode, p.condition].some((v) => (v ?? '').toLowerCase().includes(needle))).sort(byName);
  return (
    <View>
      <PageTitle title={admin ? 'All patients' : 'My profile'} subtitle={admin ? 'Every registered patient, updated live.' : 'Your personal and medical information.'}
        right={admin ? <Button label="Add patient" mode={T} onPress={() => go('register')} /> : null} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
        {admin && <Field label="Search" value={q} onChangeText={setQ} placeholder="Name, patient ID or condition" style={{ flexGrow: 1, minWidth: 220, marginBottom: 6 }} />}
        {admin && <View style={{ paddingTop: 24 }}><Chip mode={T} label={showArchived ? 'Showing archived' : 'Show archived'} selected={showArchived} onPress={() => setShowArchived((v) => !v)} /></View>}
      </View>
      {!!error && <Banner tone="danger">{explain(error)}</Banner>}
      {loading ? <Txt v="small">Loading…</Txt> : list.length === 0 ? (
        <Empty title={needle ? 'No matches' : showArchived ? 'No archived patients' : admin ? 'No patients yet' : 'Set up your profile'}
          body={needle ? 'Try a different name, ID or condition.' : admin ? 'Registered patients appear here instantly.' : 'Add your details to create your personal profile.'}
          action={!needle && !showArchived ? <Button label={admin ? 'Add the first patient' : 'Set up my profile'} mode={T} onPress={() => go(admin ? 'register' : 'patientEdit')} /> : null} />
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -8 }}>
          {list.map((p) => <View key={p.id} style={{ width: `${100 / cols}%`, padding: 8 }}><PatientCard p={p} T={T} admin={admin} owners={owners} onOpen={() => go('patient', { id: p.id })} /></View>)}
        </View>)}
    </View>);
}

export function PatientDetail({ me, T, go, id }) {
  useTick();
  const { width } = useWindowDimensions(); const admin = me.role === 'admin'; const { confirm, notify } = useFeedback();
  const { data: p, loading } = useDoc(`patients/${id}`, [id]);
  const cards = useQuery(() => cardsQuery(me.uid, me.role, id), [id]);
  const reqs = useQuery(() => serviceRequestsQuery(me.uid, me.role, id), [id]);
  const intakes = useQuery(() => medicationIntakesQuery(id), [id]);
  const owners = useUsersMap(admin);
  if (loading) return <Txt v="small">Loading…</Txt>;
  if (!p) return <Empty title="Patient not found" body="It may have been removed from your access." action={<Button label="Back to patients" mode={T} onPress={() => go('patients')} />} />;
  const two = width >= 900;
  const archive = async () => {
    if (!(await confirm({ title: 'Archive this patient?', body: 'The record is kept and can still be read by admins. It will no longer appear in active lists.', confirmLabel: 'Archive', danger: true }))) return;
    try { await call('archivePatient', { patientId: p.id, expectedVersion: p.version }); notify('Patient archived.'); go('patients'); } catch (e) { notify(explain(e), 'danger'); }
  };
  const deactivate = async (c) => {
    if (!(await confirm({ title: `Deactivate card …${c.id.slice(-4)}?`, body: 'The card will stop working for this patient.', confirmLabel: 'Deactivate', danger: true }))) return;
    try { await call('deactivateCard', { uid: c.id, expectedVersion: c.version, confirm: true }); notify('Card deactivated.'); } catch (e) { notify(explain(e), 'danger'); }
  };
  return (
    <View>
      <PageTitle title={p.name} subtitle={`Patient ID ${p.patientCode}`}
        right={<>
          {admin && !p.archived && !cards.loading && !cards.error && !cards.docs.some((card) => card.status === 'active') && <Button label="Register RFID card" mode={T} onPress={() => go('scan', { patientId: p.id })} />}
          {!p.archived && <Button label={admin ? 'Edit' : 'Edit my profile'} variant="secondary" mode={T} onPress={() => go('patientEdit', { id: p.id })} />}
          {admin && !p.archived && <Button label="Archive" variant="dangerGhost" mode={T} onPress={archive} />}
        </>} />
      {p.archived && <Banner tone="warn">This patient is archived. The record is preserved.</Banner>}
      <View style={{ flexDirection: two ? 'row' : 'column', gap: 18, alignItems: 'flex-start' }}>
        <View style={{ flex: two ? 3 : undefined, width: two ? undefined : '100%', gap: 18 }}>
          <Card>
            <Txt v="h2" style={{ marginBottom: 14 }}>Condition</Txt>
            <Txt style={{ color: p.condition ? C.ink : C.faint }}>{p.condition || 'No condition recorded.'}</Txt>
          </Card>
          <Card>
            <Txt v="h2" style={{ marginBottom: 14 }}>Prescription</Txt>
            {p.medications?.length ? p.medications.map((m, i) => (
              <View key={i} style={{ paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                <Txt v="h3">{m.name}</Txt>
                {!!m.dosage && <Txt v="small">{m.dosage}</Txt>}
                <Txt v="small">{m.scheduledTime
                  ? `${medicationScheduleLabel(m)} starting ${m.startDate ?? 'on registration'} at ${displayTime(m.scheduledTime)}${isMedicationDue(m) ? ' · due now' : ' · not due now'}`
                  : 'Schedule not set'}</Txt>
                {!!m.instructions && <Txt style={{ marginTop: 4 }}>{m.instructions}</Txt>}
              </View>)) : <Txt style={{ color: C.faint }}>No medicines recorded.</Txt>}
          </Card>
          <Card>
            <Txt v="h2" style={{ marginBottom: 10 }}>Medication intake history</Txt>
            {intakes.error ? <Banner tone="danger">{explain(intakes.error)}</Banner> : intakes.loading
              ? <Txt v="small">Loading intake history…</Txt>
              : intakes.docs.length === 0 ? <Txt v="small">No doses have been logged.</Txt>
                : [...intakes.docs].sort((a, b) => (b.loggedAt ?? 0) - (a.loggedAt ?? 0)).slice(0, 10).map((entry) => (
                  <View key={entry.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
                    <Txt v="h3">{entry.medicationName}</Txt>
                    <Txt v="small">Logged {fmt(entry.loggedAt) || '—'} · scheduled {entry.scheduledTime}</Txt>
                  </View>))}
          </Card>
          {!!p.notes && <Card><Txt v="h2" style={{ marginBottom: 10 }}>Notes</Txt><Txt>{p.notes}</Txt></Card>}
        </View>
        <View style={{ flex: two ? 2 : undefined, width: two ? undefined : '100%', gap: 18 }}>
          <Card>
            <Txt v="h2" style={{ marginBottom: 14 }}>Record</Txt>
            <KV k="Patient ID">{p.patientCode}</KV>
            {admin && <KV k="Registered by">{owners[p.ownerUserId]?.email ?? p.ownerUserId}</KV>}
            <KV k="Registered">{fmt(p.createdAt) || '—'}</KV><KV k="Last updated">{fmt(p.updatedAt) || '—'}</KV><KV k="Version">{String(p.version)}</KV>
          </Card>
          <Card>
            <Txt v="h2" style={{ marginBottom: 10 }}>RFID cards</Txt>
            {cards.error ? <Banner tone="danger">{explain(cards.error)}</Banner> : cards.docs.length === 0 ? <Txt v="small">No card registered yet.</Txt> : cards.docs.map((c) => (
              <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 8, flexWrap: 'wrap' }}>
                <View><Txt v="h3">Card …{c.id.slice(-4)}</Txt><Badge text={c.status} /></View>
                {admin && c.status === 'active' && <Button label="Deactivate" small variant="dangerGhost" mode={T} onPress={() => deactivate(c)} />}
              </View>))}
          </Card>
          <Card>
            <Txt v="h2" style={{ marginBottom: 10 }}>Service requests</Txt>
            {reqs.docs.length === 0 ? <Txt v="small">None yet.</Txt> : [...reqs.docs].sort(byNewest).map((r) => (
              <View key={r.id} style={{ paddingVertical: 8, gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><Txt v="h3" style={{ flexShrink: 1 }}>{CATEGORY[r.category] ?? r.category}</Txt><Badge text={r.status} /></View>
                <Txt v="small">{r.message}</Txt>{!!r.note && <Txt v="small">Admin note: {r.note}</Txt>}
              </View>))}
          </Card>
        </View>
      </View>
    </View>);
}

const blankMed = () => ({
  k: Math.random().toString(36).slice(2),
  name: '',
  dosage: '',
  schedule: 'Daily',
  frequency: 1,
  startDate: formatLocalDate(),
  instructions: '',
  scheduledTime: '',
});
const fromDoc = (p) => ({
  name: p.name,
  condition: p.condition ?? '',
  notes: p.notes ?? '',
  meds: (p.medications ?? []).map((m) => {
    const blank = blankMed();
    return {
      ...blank,
      ...m,
      k: blank.k,
      schedule: SCHEDULES.includes(m.schedule) ? m.schedule : 'Daily',
      frequency: FREQUENCIES.includes(m.frequency) ? m.frequency : 1,
      startDate: normalizeStartDate(m.startDate) ?? legacyStartDate(p),
    };
  }),
});

// Admin registration and the signed-in patient's own profile editor.
export function PatientForm({ me, T, go, id }) {
  const admin = me.role === 'admin'; const { notify } = useFeedback(); const edit = !!id;
  const profile = !admin;
  const { docs: owned } = useQuery(() => profile ? patientsQuery(me.uid, me.role) : null, [me.uid, me.role], { skip: !profile || edit });
  const profileId = id ?? owned?.[0]?.id;
  const { data: latest, loading } = useDoc((edit || (profile && profileId)) ? `patients/${profileId}` : null, [profileId]);
  const creatingProfile = profile && !profileId;
  const users = useUsersMap(admin && !edit);
  const [f, setF] = useState({ name: '', condition: '', notes: '', meds: [] }); const [owner, setOwner] = useState(null);
  const [errs, setErrs] = useState({}); const [banner, setBanner] = useState(null); const [conflict, setConflict] = useState(false); const [picker, setPicker] = useState(null); const base = useRef(null);
  useEffect(() => { if (edit && latest && base.current === null) { base.current = latest.version; setF(fromDoc(latest)); } }, [latest]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const setMed = (k, key) => (v) => setF((x) => ({ ...x, meds: x.meds.map((m) => (m.k === k ? { ...m, [key]: v } : m)) }));
  const validate = () => {
    const e = {}; if (!f.name.trim()) e.name = 'Enter the patient’s name.';
    f.meds.forEach((m) => {
      if (!m.name.trim() && (m.dosage || m.instructions || m.scheduledTime || m.schedule !== 'Daily' || m.frequency !== 1)) e[m.k] = 'Enter the medicine name.';
      if (m.name.trim()) {
        if (!SCHEDULES.includes(m.schedule)) e[`${m.k}:schedule`] = 'Choose a schedule.';
        if (!FREQUENCIES.includes(m.frequency)) e[`${m.k}:frequency`] = 'Choose a frequency from 1 to 5.';
        if (!normalizeStartDate(m.startDate)) e[`${m.k}:startDate`] = 'Choose a valid start date.';
        if (!normalizeScheduledTime(m.scheduledTime)) e[`${m.k}:time`] = 'Choose a valid scheduled time.';
      }
    });
    setErrs(e); return Object.keys(e).length === 0;
  };
  const submit = async () => {
    setBanner(null); if (!validate()) return;
    const medications = f.meds.filter((m) => m.name.trim()).map(({ name, dosage, schedule, frequency, startDate, instructions, scheduledTime }) => ({
      name, dosage, schedule, frequency, startDate, instructions, scheduledTime: normalizeScheduledTime(scheduledTime),
    }));
    const payload = { name: f.name, condition: f.condition, notes: f.notes, medications };
    if (edit || (profile && latest)) { payload.patientId = profileId; payload.expectedVersion = base.current; } else if (owner) payload.ownerUserId = owner;
    try { const r = await call('savePatient', payload); notify(edit || (profile && latest) ? 'Profile updated.' : profile ? 'Profile created.' : `Patient registered. ID ${r.patientCode}`); go('patient', { id: r.patientId }); }
    catch (e) { if (e.code === 'aborted') setConflict(true); else setBanner(explain(e)); }
  };
  const onPickerChange = (event, selectedDate) => {
    if (event?.type === 'dismissed') {
      setPicker(null);
      return;
    }
    if (!selectedDate || !picker) return;
    const value = picker.mode === 'time'
      ? `${String(selectedDate.getHours()).padStart(2, '0')}:${String(selectedDate.getMinutes()).padStart(2, '0')}`
      : formatLocalDate(selectedDate);
    setMed(picker.medKey, picker.mode === 'time' ? 'scheduledTime' : 'startDate')(value);
    if (Platform.OS === 'android') setPicker(null);
  };
  const reload = () => { base.current = latest.version; setF(fromDoc(latest)); setConflict(false); setBanner(null); };
  if ((edit || profileId) && loading || (profile && !id && owned.loading)) return <Txt v="small">Loading…</Txt>;
  if ((edit || profileId) && !latest && !creatingProfile) return <Empty title="Patient not found" action={<Button label="Back" mode={T} onPress={() => go('patients')} />} />;
  const activeUsers = Object.values(users).filter((u) => u.status === 'active').sort((a, b) => a.email.localeCompare(b.email));
  return (
    <View>
      <PageTitle title={profile ? (latest ? 'Edit my profile' : 'Set up my profile') : edit ? `Edit ${latest.name}` : 'Add patient'} subtitle={profile ? 'Update your personal and medical information.' : edit ? `Patient ID ${latest.patientCode}` : 'A unique patient ID is created when you save.'} />
      {conflict && <Banner tone="warn">This record changed while you were editing. Review the latest version, then retry. <Txt v="small" onPress={reload} style={{ color: T.accentDark, fontWeight: '700' }}>Load latest values</Txt></Banner>}
      {!!banner && <Banner tone="danger">{banner}</Banner>}
      <View style={{ maxWidth: 760 }}>
        <Card style={{ marginBottom: 18 }}>
          <Txt v="h2" style={{ marginBottom: 14 }}>Patient</Txt>
          <Field label="Full name" value={f.name} onChangeText={set('name')} maxLength={80} error={errs.name} autoCapitalize="words" />
          <Field label="Medical condition" value={f.condition} onChangeText={set('condition')} maxLength={300} multiline hint="Diagnosis or reason for medication." />
        </Card>
        <Card style={{ marginBottom: 18 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
            <Txt v="h2">Prescription</Txt>
            {f.meds.length < 20 && <Button label="Add medicine" small variant="secondary" mode={T} onPress={() => setF((x) => ({ ...x, meds: [...x.meds, blankMed()] }))} />}
          </View>
          {f.meds.length === 0 && <Txt v="small" style={{ marginBottom: 6 }}>No medicines added. Add each medicine with its dose and schedule.</Txt>}
          {f.meds.map((m, i) => (
            <View key={m.k} style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14, marginTop: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Txt v="h3">Medicine {i + 1}</Txt>
                <Button label="Remove" small variant="dangerGhost" mode={T} accessibilityLabel={`Remove medicine ${i + 1}`} onPress={() => setF((x) => ({ ...x, meds: x.meds.filter((y) => y.k !== m.k) }))} />
              </View>
              <Field label={`Medicine ${i + 1} name`} value={m.name} onChangeText={setMed(m.k, 'name')} maxLength={80} error={errs[m.k]} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <Field label={`Medicine ${i + 1} dosage`} value={m.dosage} onChangeText={setMed(m.k, 'dosage')} maxLength={40} style={{ flexGrow: 1, minWidth: 160 }} />
              </View>
              <Txt v="label">Medicine frequency</Txt>
              <View style={{ flexDirection: 'row', gap: 12, marginBottom: 14 }}>
                <WheelSelector label="Schedule" value={m.schedule} options={SCHEDULES} onChange={setMed(m.k, 'schedule')} mode={T} />
                <WheelSelector label="Frequency" value={m.frequency} options={FREQUENCIES} onChange={setMed(m.k, 'frequency')} mode={T} />
              </View>
              <Txt v="small" style={{ marginBottom: 14 }}>Every {m.frequency} {({ Daily: 'day', Monthly: 'month', Yearly: 'year' })[m.schedule] ?? 'period'}{m.frequency === 1 ? '' : 's'}.</Txt>
              {!!errs[`${m.k}:schedule`] && <Txt v="small" style={{ color: C.danger }}>{errs[`${m.k}:schedule`]}</Txt>}
              {!!errs[`${m.k}:frequency`] && <Txt v="small" style={{ color: C.danger }}>{errs[`${m.k}:frequency`]}</Txt>}
              <View style={{ marginBottom: 14 }}>
                <Txt v="label">{`Medicine ${i + 1} start date`}</Txt>
                <Button label={dateFromLocalDate(m.startDate).toLocaleDateString()} variant="secondary" mode={T} onPress={() => setPicker({ medKey: m.k, mode: 'date' })} accessibilityLabel={`Choose medicine ${i + 1} start date`} />
                {!!errs[`${m.k}:startDate`] && <Txt v="small" style={{ color: C.danger, marginTop: 4 }}>{errs[`${m.k}:startDate`]}</Txt>}
              </View>
              <View style={{ marginBottom: 14 }}>
                <Txt v="label">{`Medicine ${i + 1} scheduled time`}</Txt>
                <Button label={displayTime(m.scheduledTime)} variant="secondary" mode={T} onPress={() => setPicker({ medKey: m.k, mode: 'time' })} accessibilityLabel={`Choose medicine ${i + 1} scheduled time`} />
                <Txt v="small" style={{ marginTop: 4 }}>Daily local time on each scheduled date.</Txt>
                {!!errs[`${m.k}:time`] && <Txt v="small" style={{ color: C.danger, marginTop: 4 }}>{errs[`${m.k}:time`]}</Txt>}
              </View>
              {picker?.medKey === m.k && (
                <View style={{ marginBottom: 14 }}>
                  <DateTimePicker
                    value={picker.mode === 'time' ? dateFromTime(m.scheduledTime) : dateFromLocalDate(m.startDate)}
                    mode={picker.mode}
                    display={Platform.OS === 'android' ? (picker.mode === 'time' ? 'clock' : 'calendar') : 'spinner'}
                    minimumDate={picker.mode === 'date' ? new Date(1900, 0, 1) : undefined}
                    maximumDate={picker.mode === 'date' ? new Date(2099, 11, 31) : undefined}
                    onChange={onPickerChange}
                  />
                  {Platform.OS !== 'android' && <Button label="Done" small variant="secondary" mode={T} onPress={() => setPicker(null)} />}
                </View>)}
              <Field label={`Medicine ${i + 1} instructions`} value={m.instructions} onChangeText={setMed(m.k, 'instructions')} maxLength={200} multiline />
            </View>))}
        </Card>
        <Card style={{ marginBottom: 18 }}>
          <Field label="Notes" value={f.notes} onChangeText={set('notes')} maxLength={500} multiline hint="Anything else the care team should know." />
          {admin && !edit && (
            <View><Txt v="label">Register under</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Chip mode={T} label="Me (admin)" selected={owner === null} onPress={() => setOwner(null)} />
                {activeUsers.filter((u) => u.id !== me.uid).map((u) => <Chip key={u.id} mode={T} label={u.email} selected={owner === u.id} onPress={() => setOwner(u.id)} />)}
              </View></View>)}
        </Card>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <Button label={profile ? (latest ? 'Save profile' : 'Create profile') : edit ? 'Save changes' : 'Save patient'} mode={T} onPress={submit} />
          <Button label="Cancel" variant="secondary" mode={T} onPress={() => go(edit || (profile && latest) ? 'patient' : 'patients', edit || (profile && latest) ? { id: profileId } : {})} />
        </View>
      </View>
    </View>);
}
