import React, { useState } from 'react';
import { View, Text, FlatList, Alert, TextInput } from 'react-native';
import { call, col } from '../data/firebase';
import { useQuery, useTick, approvalsQuery, alertsQuery, auditQuery, devicesQuery, isOnline } from '../data/live';
import { explain } from '../data/errors';
import { ActionButton } from '../ui/Parts';

// Sensitive actions: server requires fresh sign-in (<5 min). On 'reauth-required' prompt re-auth, then retry.
const run = (fn, data) => call(fn, data).catch((e) => Alert.alert(explain(e)));
const confirm = (title, body, go) => Alert.alert(title, body, [{ text: 'Cancel' }, { text: 'Confirm', style: 'destructive', onPress: go }]);

export const Approvals = ({ T }) => { const { docs } = useQuery(approvalsQuery, []);
  return <FlatList style={{ padding: 14 }} data={docs} keyExtractor={(d) => d.id} ListEmptyComponent={<Text>Nothing waiting for approval.</Text>}
    renderItem={({ item: a }) => <View style={{ paddingVertical: 10 }}><Text>{a.type} · card …{a.uid.slice(-4)} · pending</Text>
      <ActionButton theme={T} label="Approve" onPress={() => run('decideApproval', { approvalId: a.id, decision: 'approved' })} />
      <ActionButton theme={T} danger label="Reject" onPress={() => run('decideApproval', { approvalId: a.id, decision: 'rejected' })} /></View>} />; };

export const Users = ({ T }) => { const { docs } = useQuery(() => col('users').limit(200), []);
  return <FlatList style={{ padding: 14 }} data={docs} keyExtractor={(d) => d.id}
    renderItem={({ item: u }) => <View style={{ paddingVertical: 10 }}><Text>{u.email} · {u.role} · {u.status}</Text>
      {u.status !== 'active' && <ActionButton theme={T} label="Approve as user" onPress={() => run('setUserAccess', { targetUid: u.id, role: 'user', status: 'active' })} />}
      {u.status === 'active' && <ActionButton theme={T} danger label="Suspend" onPress={() => confirm('Suspend this user?', 'They are signed out immediately.', () => run('setUserAccess', { targetUid: u.id, role: u.role, status: 'suspended' }))} />}
      <ActionButton theme={T} danger label="Force sign-out" onPress={() => confirm('Sign this user out everywhere?', '', () => run('forceSignOut', { targetUid: u.id }))} /></View>} />; };

export const AdminDevices = ({ T }) => { useTick(); const { docs } = useQuery(() => devicesQuery(null, 'admin'), []); const [code, setCode] = useState('');
  return <View style={{ padding: 14, flex: 1 }}>
    <ActionButton theme={T} label="Create pairing code" onPress={async () => { const r = await call('createPairingCode', { name: 'RFID reader' }).catch((e) => Alert.alert(explain(e))); if (r) setCode(r.code); }} />
    {!!code && <Text selectable style={{ fontSize: 22, marginVertical: 8 }}>{code} (single use, 10 minutes)</Text>}
    <FlatList data={docs} keyExtractor={(d) => d.id} renderItem={({ item: d }) => <View style={{ paddingVertical: 8 }}>
      <Text>{d.name} · {d.status} · {isOnline(d) ? 'online' : 'offline'}</Text>
      <ActionButton theme={T} danger label="Revoke device" onPress={() => confirm('Revoke this device?', 'It is rejected on its next message.', () => run('revokeDevice', { deviceId: d.id, confirm: true }))} />
      <ActionButton theme={T} danger label="Rotate credential" onPress={() => confirm('Rotate credential?', 'The reader must be re-paired with a new code.', async () => { const r = await run('revokeDevice', { deviceId: d.id, confirm: true, rotate: true }); if (r?.code) setCode(r.code); })} /></View>} /></View>; };

const Feed = ({ q, line }) => { const { docs } = useQuery(q, []); return <FlatList style={{ padding: 14 }} data={docs} keyExtractor={(d) => d.id} renderItem={({ item }) => <Text style={{ paddingVertical: 4 }}>{line(item)}</Text>} />; };
export const Alerts = () => <Feed q={alertsQuery} line={(a) => `${a.severity} · ${a.kind}${a.deviceId ? ` · ${a.deviceId}` : ''}`} />;
export const Audit = () => <Feed q={auditQuery} line={(a) => `${a.type} · ${a.actorUid ?? 'system'} · ${a.outcome}`} />;
