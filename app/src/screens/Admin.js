import React from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, pendingRequestsQuery, patientsQuery, useUsersMap, usersQuery, fmt, byNewest } from '../data/live';
import { explain } from '../data/errors';
import { Card, Txt, Button, Badge, Empty, PageTitle, Section, Banner } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';
import { CATEGORY } from './Patients';

// Admin decisions: card registrations and service requests, live.
export function Approvals({ me, T, go }) {
  const { notify } = useFeedback();
  const reqs = useQuery(pendingRequestsQuery, []);
  const pats = useQuery(() => patientsQuery(me.uid, 'admin'), [me.uid]); const users = useUsersMap(true);
  const P = Object.fromEntries(pats.docs.map((p) => [p.id, p])); const who = (id) => users[id]?.email ?? 'a user';
  const run = async (fn, data, ok) => { try { await call(fn, data); notify(ok); } catch (e) { notify(explain(e), 'danger'); } };
  return (
    <View>
      <PageTitle title="Approvals" subtitle="New requests appear here the moment a user sends them." />
      <Section title="RFID cards"><Empty title="No card approval queue" body="On Spark, a verified user confirms a scanned UID directly. Realtime Database rejects UIDs that are already registered." /></Section>
      <Section title="Service requests" hint={`${reqs.docs.length} waiting`}>
        {reqs.docs.length === 0 ? <Empty title="Nothing waiting" body="Refill, prescription and support requests show up here." /> : [...reqs.docs].sort(byNewest).map((r) => (
          <Card key={r.id} style={{ marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><Txt v="h3">{CATEGORY[r.category] ?? r.category}</Txt><Badge text="pending" /></View>
            <Txt v="small" style={{ marginTop: 4 }}>{P[r.patientId]?.name ?? 'Patient'} ({P[r.patientId]?.patientCode ?? '—'}) · from {who(r.requestedBy)} · {fmt(r.createdAt)}</Txt>
            <Txt style={{ marginTop: 8 }}>{r.message}</Txt>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
              <Button label="Approve" small mode={T} accessibilityLabel={`Approve request ${CATEGORY[r.category]}`} onPress={() => run('decideServiceRequest', { requestId: r.id, decision: 'approved' }, 'Request approved.')} />
              <Button label="Reject" small variant="dangerGhost" mode={T} accessibilityLabel={`Reject request ${CATEGORY[r.category]}`} onPress={() => run('decideServiceRequest', { requestId: r.id, decision: 'rejected' }, 'Request rejected.')} />
              {P[r.patientId] && <Button label="Open patient" small variant="secondary" mode={T} onPress={() => go('patient', { id: r.patientId })} />}
            </View>
          </Card>))}
      </Section>
    </View>);
}

export function Users({ me, T }) {
  const { confirm, notify } = useFeedback(); const { docs, loading } = useQuery(usersQuery, []);
  const run = async (fn, data, ok) => { try { await call(fn, data); notify(ok); } catch (e) { notify(explain(e), 'danger'); } };
  const list = [...docs].sort((a, b) => a.email.localeCompare(b.email));
  const suspend = async (u) => { if (await confirm({ title: `Suspend ${u.email}?`, body: 'Realtime Database will deny their future data access. Their Firebase Authentication session cannot be revoked on Spark.', confirmLabel: 'Suspend', danger: true })) run('setUserAccess', { targetUid: u.id, status: 'suspended' }, 'User suspended.'); };
  return (
    <View>
      <PageTitle title="Users" subtitle="Accounts appear after email verification. Admin roles are granted by the project owner in Realtime Database." />
      <Banner tone="warn">Suspension blocks Realtime Database access after the next rules check; Spark cannot revoke existing Firebase Authentication sessions or delete accounts.</Banner>
      {!loading && list.length === 0 ? <Empty title="No accounts yet" /> : list.map((u) => (
        <Card key={u.id} style={{ marginBottom: 12 }} pad={16}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <View style={{ flexShrink: 1 }}><Txt v="h3">{u.email}</Txt><View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}><Badge text={u.role === 'none' ? 'no role' : u.role} tone={u.role === 'admin' ? 'info' : 'neutral'} /><Badge text={u.status} /></View></View>
            {u.id !== me.uid && (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {u.status !== 'active' && <Button label="Reactivate" small mode={T} accessibilityLabel={`Reactivate ${u.email}`} onPress={() => run('setUserAccess', { targetUid: u.id, role: 'user', status: 'active' }, 'User reactivated.')} />}
                {u.status === 'active' && <Button label="Suspend" small variant="dangerGhost" mode={T} accessibilityLabel={`Suspend ${u.email}`} onPress={() => suspend(u)} />}
              </View>)}
          </View>
        </Card>))}
    </View>);
}

