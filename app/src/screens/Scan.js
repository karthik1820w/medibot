import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useTick, patientsQuery, devicesQuery, isOnline, byName } from '../data/live';
import { transport } from '../transport/DeviceTransport';
import { explain } from '../data/errors';
import { Card, Txt, Button, Chip, Banner, Empty, PageTitle } from '../ui/Parts';

// Choose patient -> hold card to the reader -> the UID is shown (NOT saved) -> confirm -> backend saves and confirms.
export function ScanScreen({ me, T, go, patientId: initial }) {
  useTick();
  const pats = useQuery(() => patientsQuery(me.uid, me.role), [me.uid, me.role]); const devs = useQuery(() => devicesQuery(me.uid, me.role), [me.uid, me.role]);
  const [pid, setPid] = useState(initial ?? null); const [did, setDid] = useState(null); const [sess, setSess] = useState(null); const [s, setS] = useState(null); const [msg, setMsg] = useState(null);
  useEffect(() => { if (!sess) return undefined; return transport.watch(sess, setS); }, [sess]);
  const patients = pats.docs.filter((p) => !p.archived).sort(byName); const patient = patients.find((p) => p.id === pid);
  const online = devs.docs.filter((d) => d.status === 'active' && isOnline(d)); const device = online.find((d) => d.id === did) ?? online[0];
  const reset = () => { setSess(null); setS(null); setMsg(null); };
  const start = async () => { setMsg(null); setS(null); try { setSess(await transport.startScan(patient.id, device.id)); } catch (e) { setMsg({ tone: 'danger', text: explain(e) }); } };
  const confirm = async () => {
    try { const r = await call('confirmCardRegistration', { sessionId: sess }); setMsg({ tone: 'ok', text: r.status === 'pending' ? 'Card saved. It will work once an admin approves it.' : 'Card registered and confirmed.' }); }
    catch (e) { setMsg({ tone: 'danger', text: e.code === 'already-exists' ? (e.details?.existingPatientName ? `This RFID card is already registered to ${e.details.existingPatientName}.` : 'This RFID card is already registered.') : explain(e) }); }
  };
  if (!pats.loading && patients.length === 0) return <><PageTitle title="Scan card" /><Empty title={me.role === 'admin' ? 'Register a patient first' : 'Set up your profile first'} body="A card is linked to a patient profile, so set one up before scanning." action={<Button label={me.role === 'admin' ? 'Add patient' : 'Set up my profile'} mode={T} onPress={() => go(me.role === 'admin' ? 'register' : 'patientEdit')} />} /></>;
  const done = msg?.tone === 'ok' || s?.status === 'duplicate';
  return (
    <View>
      <PageTitle title="Scan card" subtitle="Register an RFID card to a patient." />
      <View style={{ maxWidth: 760, gap: 18 }}>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>1. Choose the patient</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{patients.map((p) => <Chip key={p.id} mode={T} label={`${p.name} · ${p.patientCode}`} selected={pid === p.id} onPress={() => { setPid(p.id); reset(); }} />)}</View>
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>2. Reader</Txt>
          {online.length === 0 ? <Banner tone="warn" style={{ marginBottom: 0 }}>No reader is online. Scanning is unavailable. Check the reader’s power and Wi-Fi, then wait a few seconds. This page updates by itself.</Banner> : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{online.map((d) => <Chip key={d.id} mode={T} label={`${d.name} · online`} selected={device?.id === d.id} onPress={() => { setDid(d.id); reset(); }} />)}</View>)}
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>3. Scan and confirm</Txt>
          {!sess && <Button label="Start scan" mode={T} disabled={!patient || !device} onPress={start} />}
          {!patient && <Txt v="small" style={{ marginTop: 8 }}>Choose a patient to continue.</Txt>}
          {s?.status === 'waiting' && <Banner tone="info" style={{ marginBottom: 0 }}>Hold the card to the reader… you have 60 seconds.</Banner>}
          {s?.status === 'uid_received' && !done && (
            <View style={{ gap: 12 }}>
              <Banner tone="info" style={{ marginBottom: 0 }}>The reader sent card <Txt style={{ fontWeight: '700' }}>{s.uid}</Txt> (not saved yet).{s.alreadyRegistered ? ' This card looks already registered.' : ''}</Banner>
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}><Button label="Confirm and save" mode={T} onPress={confirm} /><Button label="Cancel" variant="secondary" mode={T} onPress={reset} /></View>
            </View>)}
          {!!msg && <Banner tone={msg.tone} style={{ marginTop: 12, marginBottom: 0 }}>{msg.text}</Banner>}
          {(done || msg?.tone === 'danger') && <View style={{ marginTop: 12 }}><Button label="Scan another card" variant="secondary" mode={T} onPress={reset} /></View>}
        </Card>
      </View>
    </View>);
}
