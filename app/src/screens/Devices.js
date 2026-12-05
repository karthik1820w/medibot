import React from 'react';
import { View } from 'react-native';
import { useQuery, useTick, useReaderHeartbeats, patientsQuery, cardsQuery, devicesQuery, isOnline, fmt } from '../data/live';
import { explain } from '../data/errors';
import { Card, Txt, Badge, Empty, Banner, PageTitle } from '../ui/Parts';

const Status = ({ d }) => (d.status !== 'active' ? <Badge text={d.status === 'rekey_required' ? 'needs re-pairing' : d.status} status={d.status} /> : isOnline(d) ? <Badge text="Online" status="online" /> : <Badge text="Offline" status="offline" />);
const seen = (d) => (d.lastSeenAt ? `Last seen ${fmt(d.lastSeenAt)}` : 'Never connected');

export function UserDevices({ me, T }) {
  useTick(); const { docs, loading } = useQuery(() => devicesQuery(me.role), [me.role]);
  const heartbeats = useReaderHeartbeats(docs, me.role !== 'admin');
  const readerDocs = me.role === 'admin' ? docs : docs.map((d) => ({ ...d, lastSeenAt: heartbeats.lastSeenAt[d.id] }));
  const { docs: patients } = useQuery(() => patientsQuery(me.uid, me.role), [me.uid, me.role]);
  const patient = patients[0];
  const { docs: cards, loading: cardsLoading } = useQuery(() => patient ? cardsQuery(me.uid, me.role, patient.id) : null, [me.uid, me.role, patient?.id]);
  return (
    <View>
      <PageTitle title="Devices" subtitle="Your RFID card and registered ESP32 readers available for scanning." />
      <Card style={{ marginBottom: 12 }}>
        <Txt v="h2">Assigned card</Txt>
        {cardsLoading ? <Txt v="small" style={{ marginTop: 6 }}>Loading card…</Txt> : cards.filter((card) => card.status === 'active').length === 0
          ? <Txt v="small" style={{ marginTop: 6 }}>No active card is assigned. Ask an administrator to register one.</Txt>
          : cards.filter((card) => card.status === 'active').map((card) => (
            <View key={card.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
              <Txt>Card …{card.id.slice(-4)}</Txt><Badge text="Active" status="active" />
            </View>))}
      </Card>
      <Txt v="h2" style={{ marginBottom: 10 }}>Available RFID readers</Txt>
      {heartbeats.error && <Banner tone="danger">{explain(heartbeats.error)}</Banner>}
      {!loading && !heartbeats.loading && readerDocs.length === 0 ? <Empty title="No readers registered" body="No RFID reader is available. Contact your administrator." /> : readerDocs.map((d) => (
        <Card key={d.id} style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><Txt v="h2">{d.name}</Txt><Status d={d} /></View>
          <Txt v="small" style={{ marginTop: 4 }}>{seen(d)}</Txt>
          {!(d.status === 'active' && isOnline(d)) && <Banner tone="warn" style={{ marginTop: 12, marginBottom: 0 }}>Offline means no heartbeat arrived in the last 90 seconds. Check reader power, Wi-Fi, Firebase settings, registration, and deployed database rules.</Banner>}
        </Card>))}
      {(loading || heartbeats.loading) && <Txt v="small">Checking reader availability…</Txt>}
    </View>);
}
