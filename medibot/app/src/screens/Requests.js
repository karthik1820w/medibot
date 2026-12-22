import React, { useState } from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, patientsQuery, serviceRequestsQuery, fmt, byName, byNewest } from '../data/live';
import { explain } from '../data/errors';
import { Card, Txt, Button, Field, Badge, Chip, Empty, Banner, PageTitle } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';
import { CATEGORY } from './Patients';

// User side: ask the care team for something. Admins decide in Approvals.
export function RequestsScreen({ me, T, go, patientId: initial }) {
  const { notify } = useFeedback();
  const pats = useQuery(() => patientsQuery(me.uid, me.role), [me.uid, me.role]); const reqs = useQuery(() => serviceRequestsQuery(me.uid, me.role), [me.uid, me.role]);
  const [pid, setPid] = useState(initial ?? null); const [cat, setCat] = useState('medication_refill'); const [msg, setMsg] = useState(''); const [err, setErr] = useState(null);
  const patients = pats.docs.filter((p) => !p.archived).sort(byName); const byId = Object.fromEntries(pats.docs.map((p) => [p.id, p]));
  const send = async () => {
    setErr(null); if (!pid) return setErr('Choose a patient.'); if (!msg.trim()) return setErr('Describe what you need.');
    try { await call('createServiceRequest', { patientId: pid, category: cat, message: msg }); setMsg(''); notify('Request sent to the care team.'); } catch (e) { setErr(explain(e)); }
  };
  return (
    <View>
      <PageTitle title="Service requests" subtitle="Ask the care team for a refill, a prescription change or help. You’ll see their decision here instantly." />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
        <Card style={{ flexGrow: 1, flexBasis: 340, maxWidth: 560 }}>
          <Txt v="h2" style={{ marginBottom: 12 }}>New request</Txt>
          {patients.length === 0 ? <Empty title={me.role === 'admin' ? 'Register a patient first' : 'Set up your profile first'} action={<Button label={me.role === 'admin' ? 'Register patient' : 'Set up my profile'} mode={T} onPress={() => go(me.role === 'admin' ? 'register' : 'patientEdit')} />} /> : (<>
            <Txt v="label">Patient</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>{patients.map((p) => <Chip key={p.id} mode={T} label={p.name} selected={pid === p.id} onPress={() => setPid(p.id)} />)}</View>
            <Txt v="label">Type of service</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>{Object.entries(CATEGORY).map(([k, v]) => <Chip key={k} mode={T} label={v} selected={cat === k} onPress={() => setCat(k)} />)}</View>
            <Field label="Message" value={msg} onChangeText={setMsg} multiline maxLength={500} />
            {!!err && <Banner tone="danger">{err}</Banner>}
            <Button label="Send request" mode={T} onPress={send} /></>)}
        </Card>
        <View style={{ flexGrow: 1, flexBasis: 340, gap: 12 }}>
          <Txt v="h2">Your requests</Txt>
          {reqs.docs.length === 0 ? <Txt v="small">No requests yet.</Txt> : [...reqs.docs].sort(byNewest).map((r) => (
            <Card key={r.id} pad={14}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><Txt v="h3" style={{ flexShrink: 1 }}>{CATEGORY[r.category] ?? r.category}</Txt><Badge text={r.status} /></View>
              <Txt v="small">{byId[r.patientId]?.name ?? 'Patient'} · {fmt(r.createdAt)}</Txt>
              <Txt style={{ marginTop: 6 }}>{r.message}</Txt>{!!r.note && <Txt v="small" style={{ marginTop: 4 }}>Admin note: {r.note}</Txt>}
            </Card>))}
        </View>
      </View>
    </View>);
}
