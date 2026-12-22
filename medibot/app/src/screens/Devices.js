import React, { useState } from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useTick, devicesQuery, isOnline, useUsersMap, fmt } from '../data/live';
import { explain } from '../data/errors';
import { Card, Txt, Button, Field, Badge, Chip, Empty, Banner, PageTitle } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';

const Status = ({ d }) => (d.status !== 'active' ? <Badge text={d.status === 'rekey_required' ? 'needs re-pairing' : d.status} status={d.status} /> : isOnline(d) ? <Badge text="Online" status="online" /> : <Badge text="Offline" status="offline" />);
const seen = (d) => (d.lastSeenAt ? `Last seen ${fmt(d.lastSeenAt)}` : 'Never connected');

export function UserDevices({ me, T }) {
  useTick(); const { docs, loading } = useQuery(() => devicesQuery(me.uid, me.role), [me.uid, me.role]);
  return (
    <View>
      <PageTitle title="Devices" subtitle="RFID readers assigned to you. Status updates live." />
      {!loading && docs.length === 0 ? <Empty title="No reader assigned" body="Ask an admin to pair a reader and assign it to you." /> : docs.map((d) => (
        <Card key={d.id} style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><Txt v="h2">{d.name}</Txt><Status d={d} /></View>
          <Txt v="small" style={{ marginTop: 4 }}>{seen(d)}</Txt>
          {!(d.status === 'active' && isOnline(d)) && <Banner tone="warn" style={{ marginTop: 12, marginBottom: 0 }}>Troubleshooting: check the reader’s power, then its Wi-Fi. If it stays offline, ask an admin to check the pairing.</Banner>}
        </Card>))}
    </View>);
}

export function AdminDevices({ me, T }) {
  useTick(); const { confirm, notify } = useFeedback(); const { docs } = useQuery(() => devicesQuery(me.uid, 'admin'), [me.uid]); const users = useUsersMap(true);
  const [name, setName] = useState(''); const [code, setCode] = useState(null);
  const active = Object.values(users).filter((u) => u.status === 'active').sort((a, b) => a.email.localeCompare(b.email));
  const run = async (fn, data, okMsg) => { try { const r = await call(fn, data); if (okMsg) notify(okMsg); return r; } catch (e) { notify(explain(e), 'danger'); return null; } };
  const makeCode = async () => { const r = await run('createPairingCode', { name: name.trim() || undefined }); if (r) { setCode(r.code); setName(''); } };
  const toggle = (d, uid) => run('updateDevice', { deviceId: d.id, name: d.name, assignedUserIds: d.assignedUserIds.includes(uid) ? d.assignedUserIds.filter((x) => x !== uid) : [...d.assignedUserIds, uid] }, 'Assignment saved.');
  const revoke = async (d, rotate) => {
    if (!(await confirm({ title: rotate ? 'Rotate this reader’s credential?' : 'Revoke this reader?', body: rotate ? 'The reader stops working until you pair it again with a new code.' : 'The reader is rejected on its very next message.', confirmLabel: rotate ? 'Rotate' : 'Revoke', danger: true }))) return;
    const r = await run('revokeDevice', { deviceId: d.id, confirm: true, rotate }, rotate ? 'Credential rotated. Use the new pairing code.' : 'Reader revoked.'); if (r?.code) setCode(r.code);
  };
  return (
    <View>
      <PageTitle title="Devices" subtitle="Pair RFID readers, assign them to users, and watch their health live." />
      <Card style={{ marginBottom: 18, maxWidth: 760 }}>
        <Txt v="h2" style={{ marginBottom: 12 }}>Pair a new reader</Txt>
        <Field label="Reader name" value={name} onChangeText={setName} maxLength={40} hint="Optional. Shown to users." />
        <Button label="Create pairing code" mode={T} onPress={makeCode} />
        {!!code && <Banner tone="info" style={{ marginTop: 14, marginBottom: 0 }}>Enter this code on the reader within 10 minutes (single use): <Txt style={{ fontWeight: '800', fontSize: 18 }} selectable>{code}</Txt></Banner>}
      </Card>
      {docs.length === 0 ? <Empty title="No readers paired yet" body="Create a pairing code above, then enter it on the reader." /> : docs.map((d) => (
        <Card key={d.id} style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><Txt v="h2">{d.name}</Txt><Status d={d} /></View>
          <Txt v="small" style={{ marginTop: 4 }}>{seen(d)} · {d.id}</Txt>
          <Txt v="label" style={{ marginTop: 14 }}>Assigned users</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {active.length === 0 ? <Txt v="small">No active users yet.</Txt> : active.map((u) => <Chip key={u.id} mode={T} label={u.email} selected={d.assignedUserIds.includes(u.id)} onPress={() => toggle(d, u.id)} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
            <Button label="Rotate credential" small variant="secondary" mode={T} onPress={() => revoke(d, true)} />
            <Button label="Revoke reader" small variant="dangerGhost" mode={T} disabled={d.status === 'revoked'} onPress={() => revoke(d, false)} />
          </View>
        </Card>))}
    </View>);
}
