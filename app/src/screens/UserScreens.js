import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, FlatList, Alert } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useTick, patientsQuery, cardsQuery, devicesQuery, isOnline } from '../data/live';
import { transport } from '../transport/DeviceTransport';
import { explain } from '../data/errors';
import { ActionButton, StatusPill } from '../ui/Parts';
import { status } from '../ui/theme';

export function Patients({ me, T, onScan }) {
  const { docs, loading, error } = useQuery(() => patientsQuery(me.uid, me.role), []);
  const [q, setQ] = useState(''); const [name, setName] = useState('');
  const list = docs.filter((p) => !p.archived && p.nameLower.includes(q.toLowerCase()));
  const add = () => call('savePatient', { name }).then(() => setName('')).catch((e) => Alert.alert(explain(e)));
  return <View style={{ flex: 1, padding: 14 }}>
    <TextInput placeholder="Search patients" value={q} onChangeText={setQ} style={{ borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 8 }} />
    {error && <Text style={{ color: T.warn }}>{explain(error)}</Text>}
    <FlatList data={list} keyExtractor={(p) => p.id} ListEmptyComponent={<Text>{loading ? 'Loading…' : 'No patients yet. Add your first patient below.'}</Text>}
      renderItem={({ item: p }) => <View style={{ paddingVertical: 10 }}>
        <Text style={{ fontSize: 17, color: T.ink }}>{p.name}</Text>{/* plain Text only: never rendered as markup/links */}
        <Cards uid={me.uid} role={me.role} patientId={p.id} T={T} />
        <ActionButton theme={T} label="Scan card" onPress={async () => onScan(p)} />
        <ActionButton theme={T} danger label="Archive patient" onPress={async () => Alert.alert('Archive this patient?', 'They\'ll be hidden from lists. Admins can restore.', [{ text: 'Cancel' }, { text: 'Archive', style: 'destructive', onPress: () => call('archivePatient', { patientId: p.id, expectedVersion: p.version }).catch((e) => Alert.alert(explain(e))) }])} />
      </View>} />
    <TextInput placeholder="New patient name" maxLength={80} value={name} onChangeText={setName} style={{ borderWidth: 1, borderRadius: 8, padding: 10, marginVertical: 8 }} />
    <ActionButton theme={T} label="Add patient" onPress={async () => name.trim() && add()} />
  </View>;
}
const Cards = ({ uid, role, patientId, T }) => {
  const { docs } = useQuery(() => cardsQuery(uid, role, patientId), [patientId]);
  return docs.map((c) => <Text key={c.id} style={{ color: T.mute }}>Card …{c.id.slice(-4)} · <StatusPill s={c.status} colors={status} /></Text>);
};

// Scan -> UID received from ESP32 (not yet saved) -> user confirms -> backend confirms.
export function Scan({ me, T, patient }) {
  useTick();
  const dev = useQuery(() => devicesQuery(me.uid, me.role), []); const [sess, setSess] = useState(null); const [s, setS] = useState(null); const [msg, setMsg] = useState('');
  useEffect(() => { if (!sess) return; return transport.watch(sess, setS); }, [sess]);
  if (!patient) return <Text style={{ padding: 16 }}>Choose a patient first, then tap Scan card.</Text>;
  const device = dev.docs.find(isOnline);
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
