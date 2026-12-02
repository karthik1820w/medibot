import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, FlatList, Alert, useWindowDimensions } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useTick, patientsQuery, cardsQuery, devicesQuery, isOnline } from '../data/live';
import { transport } from '../transport/DeviceTransport';
import { explain } from '../data/errors';
import { ActionButton, StatusPill } from '../ui/Parts';
import { status } from '../ui/theme';

export function Patients({ me, T, onScan }) {
  const { docs, loading, error } = useQuery(() => patientsQuery(me.uid, me.role), []);
  const { width } = useWindowDimensions(); const wide = width >= 900;
  const [q, setQ] = useState(''); const [name, setName] = useState('');
  const [condition, setCondition] = useState(''); const [prescription, setPrescription] = useState('');
  const list = docs.filter((p) => !p.archived && (p.nameLower || p.name || '').toLowerCase().includes(q.toLowerCase()));
  const add = async () => {
    if (!name.trim()) { Alert.alert('Patient name required', 'Enter a patient name before saving.'); return; }
    try {
      await call('savePatient', { name: name.trim(), condition: condition.trim(), prescription: prescription.trim() });
      setName(''); setCondition(''); setPrescription('');
    } catch (e) { Alert.alert(explain(e)); }
  };
  const fieldStyle = { minHeight: 46, borderWidth: 1, borderColor: T.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginTop: 6, color: T.ink, backgroundColor: '#FBFDFD' };
  return <View style={{ flex: 1, padding: wide ? 26 : 16 }}>
    <Text style={{ color: T.ink, fontSize: 25, fontWeight: '700' }}>{me.role === 'admin' ? 'Patient records' : 'Your patients'}</Text>
    <Text style={{ color: T.mute, fontSize: 14, marginTop: 5, marginBottom: 20 }}>
      {me.role === 'admin' ? 'Review authorized patient records and card registrations.' : 'Only records associated with your account are shown here.'}
    </Text>
    <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', gap: 18 }}>
      <View style={{ flex: wide ? 1.35 : 1, minHeight: 220 }}>
        <TextInput accessibilityLabel="Search patients" placeholder="Search your patient records" value={q} onChangeText={setQ}
          style={{ ...fieldStyle, marginTop: 0, marginBottom: 12 }} />
        {error && <Text accessibilityLiveRegion="polite" style={{ color: T.warn, marginBottom: 10 }}>{explain(error)}</Text>}
        <FlatList data={list} keyExtractor={(p) => p.id}
          ListEmptyComponent={<View style={{ padding: 20, backgroundColor: T.surface, borderRadius: 14, borderWidth: 1, borderColor: T.line }}>
            <Text style={{ color: T.mute }}>{loading ? 'Loading patient records…' : 'No patient records found.'}</Text>
          </View>}
          renderItem={({ item: p }) => <View style={{ padding: 17, marginBottom: 12, backgroundColor: T.surface, borderWidth: 1, borderColor: T.line, borderRadius: 14 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: T.ink }}>{p.name}</Text>
            {!!p.condition && <Text style={{ color: T.mute, marginTop: 10 }}>Condition: {p.condition}</Text>}
            {!!p.prescription && <Text style={{ color: T.mute, marginTop: 6 }}>Medication / prescription: {p.prescription}</Text>}
            <Cards uid={me.uid} role={me.role} patientId={p.id} T={T} />
            <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 10 : 0, marginTop: 8 }}>
              <View style={{ flex: 1 }}><ActionButton theme={T} label="Scan / register card" onPress={async () => onScan(p)} /></View>
              {me.role === 'admin' && <View style={{ flex: 1 }}><ActionButton theme={T} danger label="Archive patient" onPress={async () => Alert.alert('Archive this patient?', 'They\'ll be hidden from lists.', [{ text: 'Cancel' }, { text: 'Archive', style: 'destructive', onPress: () => call('archivePatient', { patientId: p.id, expectedVersion: p.version }).catch((e) => Alert.alert(explain(e))) }])} /></View>}
            </View>
          </View>} />
      </View>
      <View style={{ width: wide ? 370 : '100%', padding: 18, alignSelf: 'flex-start', backgroundColor: T.surface, borderWidth: 1, borderColor: T.line, borderRadius: 15 }}>
        <Text style={{ color: T.ink, fontSize: 18, fontWeight: '700' }}>Register a patient</Text>
        <Text style={{ color: T.mute, fontSize: 13, lineHeight: 19, marginTop: 6, marginBottom: 14 }}>
          Enter the information provided for care. Authorized admins can review these details.
        </Text>
        <Text style={{ color: T.ink, fontWeight: '600', fontSize: 13 }}>Patient name *</Text>
        <TextInput accessibilityLabel="New patient name" placeholder="Patient name" maxLength={80} value={name} onChangeText={setName}
          style={fieldStyle} />
        <Text style={{ color: T.ink, fontWeight: '600', fontSize: 13, marginTop: 14 }}>Medical condition</Text>
        <TextInput accessibilityLabel="Medical condition" placeholder="Enter the documented condition" maxLength={1000} multiline value={condition} onChangeText={setCondition}
          style={{ ...fieldStyle, minHeight: 78, textAlignVertical: 'top' }} />
        <Text style={{ color: T.ink, fontWeight: '600', fontSize: 13, marginTop: 14 }}>Medication / prescription</Text>
        <TextInput accessibilityLabel="Medication or prescription" placeholder="Enter medication or prescription details" maxLength={1000} multiline value={prescription} onChangeText={setPrescription}
          style={{ ...fieldStyle, minHeight: 90, textAlignVertical: 'top' }} />
        <Text style={{ color: T.mute, fontSize: 12, lineHeight: 17, marginTop: 12 }}>Health details are visible only to this account and authorized admins.</Text>
        <ActionButton theme={T} label="Save patient record" onPress={add} />
      </View>
    </View>
  </View>;
}
const Cards = ({ uid, role, patientId, T }) => {
  const { docs } = useQuery(() => cardsQuery(uid, role, patientId), [patientId]);
  return docs.map((c) => <Text key={c.id} style={{ color: T.mute, marginTop: 8 }}>Card …{c.id.slice(-4)} · <StatusPill s={c.status} colors={status} /></Text>);
};

// Scan -> UID received from ESP32 (not yet saved) -> user confirms -> backend confirms.
export function Scan({ me, T, patient }) {
  useTick();
  const dev = useQuery(() => devicesQuery(me.uid, me.role), []); const [sess, setSess] = useState(null); const [s, setS] = useState(null); const [msg, setMsg] = useState('');
  useEffect(() => { if (!sess) return; return transport.watch(sess, setS); }, [sess]);
  if (!patient) return <Text style={{ padding: 16 }}>Choose a patient first, then tap Scan card.</Text>;
  const device = dev.docs.find((d) => isOnline(d));
  const start = async () => { setMsg(''); setS(null); try { setSess(await transport.startScan(patient.id, device.id)); } catch (e) { setMsg(explain(e)); } };
  const confirm = async () => { try { const r = await call('confirmCardRegistration', { sessionId: sess }); setMsg(r.status === 'pending' ? 'Saved. Waiting for admin approval.' : 'Card registered and confirmed.'); }
    catch (e) { setMsg(e.code === 'already-exists' ? (e.details?.existingPatientName ? `This RFID card is already registered to ${e.details.existingPatientName}.` : 'This RFID card is already registered.') : explain(e)); } };
  return <View style={{ padding: 16, gap: 10 }}>
    <Text style={{ fontSize: 18, color: T.ink }}>Register a card for {patient.name}</Text>
    <Text>{device ? `Reader "${device.name}" is online.` : 'No reader is online. Check power and Wi-Fi, then retry.'}</Text>
    {device && !s && <ActionButton theme={T} label="Start scan" onPress={start} />}
    {s?.status === 'waiting' && <Text accessibilityLiveRegion="polite">Hold the card to the reader… (60 seconds)</Text>}
    {s?.status === 'uid_received' && <>
      <Text>Reader sent card {s.uid} (not saved yet).{s.alreadyRegistered ? ' This card looks already registered.' : ''}</Text>
      <ActionButton theme={T} label="Confirm and save" onPress={confirm} /></>}
    {!!msg && <Text accessibilityLiveRegion="polite" style={{ color: T.ink }}>{msg}</Text>}
  </View>;
}
export function Devices({ me, T }) {
  useTick();
  const { docs } = useQuery(() => devicesQuery(me.uid, me.role), []);
  return <FlatList style={{ padding: 14 }} data={docs} keyExtractor={(d) => d.id} ListEmptyComponent={<Text>No reader is assigned to you. Ask an admin.</Text>}
    renderItem={({ item: d }) => <Text style={{ paddingVertical: 8, color: T.ink }}>{d.name}: {isOnline(d) ? 'online' : `offline${d.lastSeenAt ? ` (last seen ${d.lastSeenAt.toDate().toLocaleTimeString()})` : ''}`}{isOnline(d) ? '' : '\nTroubleshoot: check power, Wi-Fi, and that the reader is paired.'}</Text>} />;
}
