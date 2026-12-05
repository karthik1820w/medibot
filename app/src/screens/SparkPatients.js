import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useDoc, fmt } from '../data/live';
import { saveProfile } from '../data/firebase';
import { explain } from '../data/errors';
import { Card, Txt, Button, Field, Empty, Banner, KV, PageTitle } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';
import { C } from '../ui/theme';

const medicationList = (value) => (Array.isArray(value) ? value : Object.values(value ?? {}));
const blankMedication = () => ({ key: Math.random().toString(36).slice(2), name: '', dosage: '', frequency: '', instructions: '' });

export function PatientsScreen({ me, T, go }) {
  const { data: profile, loading, error } = useDoc(me.uid, [me.uid]);
  return (
    <View>
      <PageTitle title="My profile" subtitle="Your private patient and medication record." />
      {error && <Banner tone="danger">{explain(error)}</Banner>}
      {loading ? <Txt v="small">Loading…</Txt> : profile ? (
        <Card>
          <Txt v="h2">{profile.name}</Txt>
          <Txt style={{ marginTop: 8, color: profile.condition ? C.ink : C.faint }}>{profile.condition || 'No condition recorded'}</Txt>
          <Txt v="small" style={{ marginTop: 12 }}>{medicationList(profile.medications).length} medicines</Txt>
          <View style={{ marginTop: 16 }}>
            <Button label="View profile" mode={T} onPress={() => go('patient', { id: me.uid })} />
          </View>
        </Card>
      ) : (
        <Empty title="No profile yet" body="Create your private patient profile. Only your signed-in account can read or change it."
          action={<Button label="Create my profile" mode={T} onPress={() => go('patientEdit')} />} />
      )}
    </View>);
}

export function PatientDetail({ me, T, go, id }) {
  const { data: profile, loading, error } = useDoc(me.uid, [me.uid]);
  if (id !== me.uid) return <Empty title="Profile not found" action={<Button label="Back" mode={T} onPress={() => go('patients')} />} />;
  if (loading) return <Txt v="small">Loading…</Txt>;
  if (error) return <Banner tone="danger">{explain(error)}</Banner>;
  if (!profile) return <Empty title="No profile yet" action={<Button label="Create my profile" mode={T} onPress={() => go('patientEdit')} />} />;
  const medications = medicationList(profile.medications);
  return (
    <View>
      <PageTitle title={profile.name} subtitle="Private to your account."
        right={<Button label="Edit profile" mode={T} onPress={() => go('patientEdit')} />} />
      <View style={{ gap: 16 }}>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>Condition</Txt>
          <Txt style={{ color: profile.condition ? C.ink : C.faint }}>{profile.condition || 'No condition recorded.'}</Txt>
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>Prescription</Txt>
          {medications.length ? medications.map((medication, index) => (
            <View key={`${medication.name}-${index}`} style={{ paddingVertical: 10, borderTopWidth: index ? 1 : 0, borderTopColor: C.line }}>
              <Txt v="h3">{medication.name}</Txt>
              {!!(medication.dosage || medication.frequency) && <Txt v="small">{[medication.dosage, medication.frequency].filter(Boolean).join(' · ')}</Txt>}
              {!!medication.instructions && <Txt style={{ marginTop: 4 }}>{medication.instructions}</Txt>}
            </View>)) : <Txt style={{ color: C.faint }}>No medicines recorded.</Txt>}
        </Card>
        {!!profile.notes && <Card><Txt v="h2" style={{ marginBottom: 10 }}>Notes</Txt><Txt>{profile.notes}</Txt></Card>}
        <Card>
          <Txt v="h2" style={{ marginBottom: 10 }}>Record</Txt>
          <KV k="Created">{fmt(profile.createdAt) || '—'}</KV>
          <KV k="Last updated">{fmt(profile.updatedAt) || '—'}</KV>
        </Card>
      </View>
    </View>);
}

export function PatientForm({ me, T, go }) {
  const { data: profile, loading, error } = useDoc(me.uid, [me.uid]);
  const { notify } = useFeedback();
  const [form, setForm] = useState({ name: '', condition: '', notes: '', medications: [] });
  const [banner, setBanner] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) setForm({
      name: profile.name ?? '',
      condition: profile.condition ?? '',
      notes: profile.notes ?? '',
      medications: medicationList(profile.medications).map((medication) => ({
        ...blankMedication(),
        ...medication,
        dosage: medication.dosage ?? '',
        frequency: medication.frequency ?? '',
        instructions: medication.instructions ?? '',
      })),
    });
  }, [profile?.updatedAt]);

  const setField = (field) => (value) => setForm((current) => ({ ...current, [field]: value }));
  const setMedication = (key, field) => (value) => setForm((current) => ({
    ...current,
    medications: current.medications.map((medication) => medication.key === key ? { ...medication, [field]: value } : medication),
  }));
  const submit = async () => {
    setBanner('');
    if (!form.name.trim()) return setBanner('Enter your name.');
    if (form.name.trim().length > 80 || form.condition.length > 300 || form.notes.length > 500) return setBanner('One or more fields exceed the allowed length.');
    if (form.medications.length > 20) return setBanner('You can add up to 20 medicines.');
    if (form.medications.some((m) => !m.name.trim() && (m.dosage || m.frequency || m.instructions))) return setBanner('Enter a medicine name or remove the empty medicine.');
    const medications = form.medications.filter((m) => m.name.trim()).map(({ name, dosage, frequency, instructions }) => ({
      name: name.trim(), dosage: dosage ?? '', frequency: frequency ?? '', instructions: instructions ?? '',
    }));
    if (medications.some((m) => m.name.length > 80 || m.dosage.length > 40 || m.frequency.length > 40 || m.instructions.length > 200)) {
      return setBanner('A medicine field exceeds the allowed length.');
    }

    setSaving(true);
    try {
      const now = Date.now();
      await saveProfile(me.uid, {
        name: form.name.trim(),
        condition: form.condition.trim(),
        notes: form.notes.trim(),
        medications,
        createdAt: profile?.createdAt ?? now,
        updatedAt: now,
      });
      notify(profile ? 'Profile updated.' : 'Profile created.');
      go('patient', { id: me.uid });
    } catch (saveError) {
      setBanner(explain({ code: saveError.code?.replace('database/', ''), message: saveError.message }));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Txt v="small">Loading…</Txt>;
  return (
    <View>
      <PageTitle title={profile ? 'Edit my profile' : 'Create my profile'} subtitle="This record is stored under your account." />
      {error && <Banner tone="danger">{explain(error)}</Banner>}
      {!!banner && <Banner tone="danger">{banner}</Banner>}
      <View style={{ maxWidth: 760 }}>
        <Card style={{ marginBottom: 18 }}>
          <Txt v="h2" style={{ marginBottom: 14 }}>Patient</Txt>
          <Field label="Full name" value={form.name} onChangeText={setField('name')} maxLength={80} autoCapitalize="words" />
          <Field label="Medical condition" value={form.condition} onChangeText={setField('condition')} maxLength={300} multiline hint="Diagnosis or reason for medication." />
        </Card>
        <Card style={{ marginBottom: 18 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
            <Txt v="h2">Prescription</Txt>
            {form.medications.length < 20 && <Button label="Add medicine" small variant="secondary" mode={T} onPress={() => setForm((current) => ({ ...current, medications: [...current.medications, blankMedication()] }))} />}
          </View>
          {!form.medications.length && <Txt v="small" style={{ marginBottom: 6 }}>No medicines added.</Txt>}
          {form.medications.map((medication, index) => (
            <View key={medication.key} style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: 14, marginTop: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Txt v="h3">Medicine {index + 1}</Txt>
                <Button label="Remove" small variant="dangerGhost" mode={T} onPress={() => setForm((current) => ({ ...current, medications: current.medications.filter((item) => item.key !== medication.key) }))} />
              </View>
              <Field label={`Medicine ${index + 1} name`} value={medication.name} onChangeText={setMedication(medication.key, 'name')} maxLength={80} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <Field label={`Medicine ${index + 1} dosage`} value={medication.dosage} onChangeText={setMedication(medication.key, 'dosage')} maxLength={40} style={{ flexGrow: 1, minWidth: 160 }} />
                <Field label={`Medicine ${index + 1} frequency`} value={medication.frequency} onChangeText={setMedication(medication.key, 'frequency')} maxLength={40} style={{ flexGrow: 1, minWidth: 160 }} />
              </View>
              <Field label={`Medicine ${index + 1} instructions`} value={medication.instructions} onChangeText={setMedication(medication.key, 'instructions')} maxLength={200} multiline />
            </View>))}
        </Card>
        <Card style={{ marginBottom: 18 }}>
          <Field label="Notes" value={form.notes} onChangeText={setField('notes')} maxLength={500} multiline />
        </Card>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <Button label={saving ? 'Saving…' : 'Save profile'} mode={T} onPress={submit} disabled={saving} />
          <Button label="Cancel" variant="secondary" mode={T} onPress={() => go(profile ? 'patient' : 'patients', profile ? { id: me.uid } : {})} disabled={saving} />
        </View>
      </View>
    </View>);
}
