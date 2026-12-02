import React, { useRef, useState } from 'react';
import { Text, View, Pressable, ActivityIndicator } from 'react-native';
const dot = { live: '#1E7A4F', reconnecting: '#8A5A00', offline: '#B3261E' };
export const LiveBadge = ({ state }) => (
  <View accessibilityLabel={`Connection ${state}`} style={{ flexDirection: 'row', alignItems: 'center' }}>
    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dot[state], marginRight: 6 }} />
    <Text style={{ color: '#405A62', fontSize: 13, fontWeight: '600' }}>{{ live: 'Live', reconnecting: 'Reconnecting…', offline: 'Offline' }[state]}</Text>
  </View>
);
// Blocks double taps while the request is in flight; shows progress.
export function ActionButton({ label, onPress, theme, danger }) {
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  return (
    <Pressable accessibilityRole="button" disabled={busy} style={{ minHeight: 48, marginTop: 10, borderRadius: 10, padding: 14, alignItems: 'center', backgroundColor: danger ? '#B3261E' : theme.accent, opacity: busy ? 0.6 : 1 }}
      onPress={async () => { if (lock.current) return; lock.current = true; setBusy(true); try { await onPress(); } finally { lock.current = false; setBusy(false); } }}>
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>{label}</Text>}
    </Pressable>);
}
export const StatusPill = ({ s, colors }) => <Text style={{ color: colors[s] ?? '#444', fontWeight: '600' }}>{s}</Text>;
