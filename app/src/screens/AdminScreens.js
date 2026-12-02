import React, { useState } from 'react';
import { View, Text, FlatList, Alert, TextInput } from 'react-native';
import { call, col } from '../data/firebase';
import { useQuery, useTick, approvalsQuery, alertsQuery, auditQuery, devicesQuery, isOnline } from '../data/live';
import { explain } from '../data/errors';
import { ActionButton } from '../ui/Parts';

// Sensitive actions: server requires fresh sign-in (<5 min). On 'reauth-required' prompt re-auth, then retry.
const run = (fn, data) => call(fn, data).catch((e) => Alert.alert(explain(e)));
const confirm = (title, body, go) => Alert.alert(title, body, [{ text: 'Cancel' }, { text: 'Confirm', style: 'destructive', onPress: go }]);
const heading = (title, subtitle, T) => <View style={{ padding: 18, paddingBottom: 10 }}>
  <Text style={{ color: T?.ink ?? '#17313A', fontSize: 24, fontWeight: '700' }}>{title}</Text>
  <Text style={{ color: T?.mute ?? '#60757C', marginTop: 5 }}>{subtitle}</Text>
</View>;
const cardStyle = (T) => ({ marginHorizontal: 16, marginBottom: 12, padding: 16, backgroundColor: T?.surface ?? '#fff', borderWidth: 1, borderColor: T?.line ?? '#DCE8EA', borderRadius: 14 });

export const Approvals = ({ T }) => { const { docs } = useQuery(approvalsQuery, []);
  return <FlatList contentContainerStyle={{ paddingBottom: 20 }} data={docs} keyExtractor={(d) => d.id}
    ListHeaderComponent={heading('Card approvals', 'Review live registration and reassignment requests.', T)}
    ListEmptyComponent={<Text style={{ color: T.mute, marginHorizontal: 18, marginTop: 8 }}>Nothing waiting for approval.</Text>}
    renderItem={({ item: a }) => <View style={cardStyle(T)}><Text style={{ color: T.ink, fontWeight: '600' }}>{a.type} · card …{a.uid.slice(-4)} · pending</Text>
      <ActionButton theme={T} label="Approve" onPress={() => run('decideApproval', { approvalId: a.id, decision: 'approved' })} />
      <ActionButton theme={T} danger label="Reject" onPress={() => run('decideApproval', { approvalId: a.id, decision: 'rejected' })} /></View>} />; };

export const Users = ({ T }) => { const { docs } = useQuery(() => col('users').limit(200), []);
  return <FlatList contentContainerStyle={{ paddingBottom: 20 }} data={docs} keyExtractor={(d) => d.id}
    ListHeaderComponent={heading('User access', 'Manage account approval and active access.', T)}
    renderItem={({ item: u }) => <View style={cardStyle(T)}><Text style={{ color: T.ink, fontWeight: '600' }}>{u.email}</Text><Text style={{ color: T.mute, marginTop: 5 }}>{u.role} · {u.status}</Text>
      {u.status !== 'active' && <ActionButton theme={T} label="Approve as user" onPress={() => run('setUserAccess', { targetUid: u.id, role: 'user', status: 'active' })} />}
      {u.status === 'active' && <ActionButton theme={T} danger label="Suspend" onPress={() => confirm('Suspend this user?', 'They are signed out immediately.', () => run('setUserAccess', { targetUid: u.id, role: u.role, status: 'suspended' }))} />}
      <ActionButton theme={T} danger label="Force sign-out" onPress={() => confirm('Sign this user out everywhere?', '', () => run('forceSignOut', { targetUid: u.id }))} /></View>} />; };

export const AdminDevices = ({ T }) => { useTick(); const { docs } = useQuery(() => devicesQuery(null, 'admin'), []); const [code, setCode] = useState('');
  return <View style={{ padding: 14, flex: 1 }}>
    {heading('Devices', 'Monitor and manage paired clinical readers.', T)}
    <ActionButton theme={T} label="Create pairing code" onPress={async () => { const r = await call('createPairingCode', { name: 'RFID reader' }).catch((e) => Alert.alert(explain(e))); if (r) setCode(r.code); }} />
    {!!code && <Text selectable style={{ fontSize: 22, marginVertical: 8 }}>{code} (single use, 10 minutes)</Text>}
    <FlatList data={docs} keyExtractor={(d) => d.id} renderItem={({ item: d }) => <View style={cardStyle(T)}>
      <Text style={{ color: T.ink, fontWeight: '600' }}>{d.name} · {d.status} · {isOnline(d) ? 'online' : 'offline'}</Text>
      <ActionButton theme={T} danger label="Revoke device" onPress={() => confirm('Revoke this device?', 'It is rejected on its next message.', () => run('revokeDevice', { deviceId: d.id, confirm: true }))} />
      <ActionButton theme={T} danger label="Rotate credential" onPress={() => confirm('Rotate credential?', 'The reader must be re-paired with a new code.', async () => { const r = await run('revokeDevice', { deviceId: d.id, confirm: true, rotate: true }); if (r?.code) setCode(r.code); })} /></View>} /></View>; };

const Feed = ({ q, line, title, subtitle, T }) => {
  const { docs } = useQuery(q, []);
  return <FlatList contentContainerStyle={{ paddingBottom: 20 }} data={docs} keyExtractor={(d) => d.id}
    ListHeaderComponent={heading(title, subtitle, T)}
    renderItem={({ item }) => <View style={cardStyle(T)}><Text style={{ color: T.ink }}>{line(item)}</Text></View>} />;
};
export const Alerts = ({ T }) => <Feed T={T} title="Security alerts" subtitle="Recent device and account events." q={alertsQuery} line={(a) => `${a.severity} · ${a.kind}${a.deviceId ? ` · ${a.deviceId}` : ''}`} />;
export const Audit = ({ T }) => <Feed T={T} title="Audit log" subtitle="Recorded administrative and patient-data actions." q={auditQuery} line={(a) => `${a.type} · ${a.actorUid ?? 'system'} · ${a.outcome}`} />;
