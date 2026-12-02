import React from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, pendingApprovalsQuery, pendingRequestsQuery, patientsQuery, useUsersMap, alertsQuery, auditQuery, usersQuery, fmt, byNewest } from '../data/live';
import { explain } from '../data/errors';
import { Card, Txt, Button, Badge, Empty, PageTitle, Section } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';
import { CATEGORY } from './Patients';

// Admin decisions: card registrations and service requests, live.
export function Approvals({ me, T, go }) {
  const { notify } = useFeedback();
  const cards = useQuery(pendingApprovalsQuery, []); const reqs = useQuery(pendingRequestsQuery, []);
  const pats = useQuery(() => patientsQuery(me.uid, 'admin'), [me.uid]); const users = useUsersMap(true);
  const P = Object.fromEntries(pats.docs.map((p) => [p.id, p])); const who = (id) => users[id]?.email ?? 'a user';
  const run = async (fn, data, ok) => { try { await call(fn, data); notify(ok); } catch (e) { notify(explain(e), 'danger'); } };
  return (
    <View>
      <PageTitle title="Approvals" subtitle="New requests appear here the moment a user sends them." />
      <Section title="Card registrations" hint={`${cards.docs.length} waiting`}>
        {cards.docs.length === 0 ? <Empty title="Nothing waiting" body="Card registrations that need approval show up here." /> : cards.docs.map((a) => (
          <Card key={a.id} style={{ marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><Txt v="h3">{a.type === 'reassign' ? 'Card reassignment' : 'New card'} …{a.uid.slice(-4)}</Txt><Badge text="pending" /></View>
            <Txt v="small" style={{ marginTop: 4 }}>For {P[a.patientId]?.name ?? 'patient'} ({P[a.patientId]?.patientCode ?? '—'}) · requested by {who(a.requestedBy)} · {fmt(a.createdAt)}</Txt>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
              <Button label="Approve" small mode={T} accessibilityLabel={`Approve card …${a.uid.slice(-4)}`} onPress={() => run('decideApproval', { approvalId: a.id, decision: 'approved' }, 'Card approved.')} />
              <Button label="Reject" small variant="dangerGhost" mode={T} accessibilityLabel={`Reject card …${a.uid.slice(-4)}`} onPress={() => run('decideApproval', { approvalId: a.id, decision: 'rejected' }, 'Card rejected.')} />
            </View>
          </Card>))}
      </Section>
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
  const list = [...docs].sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || a.email.localeCompare(b.email));
  const suspend = async (u) => { if (await confirm({ title: `Suspend ${u.email}?`, body: 'They are signed out immediately and lose all access until you approve them again.', confirmLabel: 'Suspend', danger: true })) run('setUserAccess', { targetUid: u.id, role: u.role === 'none' ? 'user' : u.role, status: 'suspended' }, 'User suspended.'); };
  const signOut = async (u) => { if (await confirm({ title: `Sign ${u.email} out everywhere?`, confirmLabel: 'Sign out', danger: true })) run('forceSignOut', { targetUid: u.id }, 'User signed out.'); };
  return (
    <View>
      <PageTitle title="Users" subtitle="New accounts have no access until you approve them." />
      {!loading && list.length === 0 ? <Empty title="No accounts yet" /> : list.map((u) => (
        <Card key={u.id} style={{ marginBottom: 12 }} pad={16}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <View style={{ flexShrink: 1 }}><Txt v="h3">{u.email}</Txt><View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}><Badge text={u.role === 'none' ? 'no role' : u.role} tone={u.role === 'admin' ? 'info' : 'neutral'} /><Badge text={u.status} /></View></View>
            {u.id !== me.uid && (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {u.status !== 'active' && <Button label="Approve as user" small mode={T} accessibilityLabel={`Approve ${u.email} as user`} onPress={() => run('setUserAccess', { targetUid: u.id, role: 'user', status: 'active' }, 'User approved.')} />}
                {u.status === 'active' && <Button label="Suspend" small variant="dangerGhost" mode={T} accessibilityLabel={`Suspend ${u.email}`} onPress={() => suspend(u)} />}
                {u.status === 'active' && <Button label="Force sign-out" small variant="secondary" mode={T} accessibilityLabel={`Force sign-out ${u.email}`} onPress={() => signOut(u)} />}
              </View>)}
          </View>
        </Card>))}
    </View>);
}

export function Alerts() {
  const { docs, loading } = useQuery(alertsQuery, []);
  return (
    <View><PageTitle title="Security alerts" subtitle="Repeated failures, unknown or revoked readers, replayed messages. Live." />
      {!loading && docs.length === 0 ? <Empty title="No alerts" body="Nothing suspicious has been detected." /> : docs.map((a) => (
        <Card key={a.id} style={{ marginBottom: 10 }} pad={14}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Badge text={a.severity} status={a.severity} /><Txt v="h3">{String(a.kind).replace(/_/g, ' ')}</Txt></View>
          <Txt v="small" style={{ marginTop: 4 }}>{[a.deviceId, a.detail, fmt(a.at)].filter(Boolean).join(' · ')}</Txt>
        </Card>))}
    </View>);
}

export function Audit() {
  const { docs, loading } = useQuery(auditQuery, []); const users = useUsersMap(true);
  return (
    <View><PageTitle title="Audit log" subtitle="Append-only record of sensitive actions. Patient details are never written here." />
      {!loading && docs.length === 0 ? <Empty title="No entries yet" /> : docs.map((a) => (
        <Card key={a.id} style={{ marginBottom: 8 }} pad={12}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><Txt v="h3">{String(a.type).replace(/_/g, ' ')}</Txt><Txt v="small">{fmt(a.at)}</Txt></View>
          <Txt v="small">{users[a.actorUid]?.email ?? a.actorUid ?? 'system'} · {a.outcome}{a.targetType ? ` · ${a.targetType}` : ''}</Txt>
        </Card>))}
    </View>);
}
