import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, ScrollView, Animated, Platform, useWindowDimensions } from 'react-native';
import { Backdrop, Logo, LiveBadge, Button, Txt } from './Parts';
import { C, BP } from './theme';

// Sidebar entries (the "keys" of each interface). Admin and User get different menus.
export const NAV = {
  user: [
    { key: 'patients', label: 'My patients' }, { key: 'register', label: 'Register patient' }, { key: 'scan', label: 'Scan card' },
    { key: 'requests', label: 'Service requests' }, { key: 'devices', label: 'Devices' }],
  admin: [
    { key: 'patients', label: 'Patients' }, { key: 'scan', label: 'Scan card' }, { key: 'approvals', label: 'Approvals' },
    { key: 'users', label: 'Users' }, { key: 'devices', label: 'Devices' },
    { key: 'alerts', label: 'Security alerts', group: 'Security' }, { key: 'audit', label: 'Audit log', group: 'Security' }],
};
const W = 276;

const Burger = ({ open }) => (
  <View style={{ width: 22, height: 16, justifyContent: 'space-between' }} accessibilityElementsHidden>
    {[0, 1, 2].map((i) => <View key={i} style={{ height: 2.5, borderRadius: 2, backgroundColor: C.ink }} />)}
  </View>);

function Sidebar({ me, T, items, active, badges, go, onSignOut, onPick, onClose, docked }) {
  const groups = [...new Set(items.map((i) => i.group ?? ''))];
  return (
    <View style={[{ width: W, backgroundColor: T.bar }, docked ? { alignSelf: 'stretch', flexShrink: 0, flexGrow: 0 } : { flex: 1 }]} accessibilityRole="navigation" accessibilityLabel={`${T.label} navigation`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 20, paddingBottom: 14, gap: 12 }}>
        <Logo color="#fff" cross={T.bar} size={36} />
        <View style={{ flex: 1 }}><Text style={{ color: '#fff', fontSize: 19, fontWeight: '700' }}>MeditBot</Text><Text style={{ color: '#BFD8DC', fontSize: 12.5 }}>{T.label}</Text></View>
        {!docked && <Pressable accessibilityRole="button" accessibilityLabel="Hide menu" onPress={onClose} style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.12)' }}>
          <Text style={{ color: '#fff', fontSize: 26, lineHeight: 28 }}>×</Text></Pressable>}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}>
        {groups.map((g) => (
          <View key={g || 'main'} style={{ marginTop: g ? 18 : 6 }}>
            {!!g && <Text style={{ color: '#9DBCC2', fontSize: 11.5, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: 12, marginBottom: 6 }}>{g}</Text>}
            {items.filter((i) => (i.group ?? '') === g).map((i) => {
              const on = active === i.key; const n = badges?.[i.key];
              return (
                <Pressable key={i.key} accessibilityRole="menuitem" accessibilityLabel={n ? `${i.label} ${n} waiting` : i.label} accessibilityState={{ selected: on }}
                  onPress={() => { go(i.key); onPick?.(); }}
                  style={({ hovered }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 46, borderRadius: 10, paddingHorizontal: 12, marginBottom: 3,
                    backgroundColor: on ? 'rgba(255,255,255,0.16)' : hovered ? 'rgba(255,255,255,0.08)' : 'transparent' })}>
                  <View style={{ width: 4, height: 20, borderRadius: 2, marginRight: 12, backgroundColor: on ? '#fff' : 'transparent' }} />
                  <Text style={{ color: '#fff', fontSize: 15.5, fontWeight: on ? '700' : '500', flex: 1, opacity: on ? 1 : 0.88 }}>{i.label}</Text>
                  {!!n && <View style={{ minWidth: 24, height: 24, borderRadius: 12, backgroundColor: '#F5B942', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}><Text style={{ color: '#3A2500', fontWeight: '800', fontSize: 12.5 }}>{n}</Text></View>}
                </Pressable>);
            })}
          </View>))}
      </ScrollView>
      <View style={{ padding: 16, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.15)' }}>
        <Text style={{ color: '#BFD8DC', fontSize: 12 }}>Signed in as</Text>
        <Text numberOfLines={1} style={{ color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 12 }}>{me.email}</Text>
        <Button label="Sign out" variant="secondary" mode={{ accent: T.bar }} onPress={onSignOut} small />
      </View>
    </View>);
}

// Slide-in drawer for phones/tablets (animates both ways); docked column on desktop.
function Drawer({ open, onClose, children }) {
  const x = useRef(new Animated.Value(-W)).current; const [mounted, setMounted] = useState(open);
  useEffect(() => {
    const native = Platform.OS !== 'web';
    if (open) { setMounted(true); Animated.timing(x, { toValue: 0, duration: 220, useNativeDriver: native }).start(); }
    else Animated.timing(x, { toValue: -W, duration: 180, useNativeDriver: native }).start(() => setMounted(false));
  }, [open]);
  if (!mounted) return null;
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 60 }}>
      <Pressable accessibilityLabel="Close navigation menu" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(10,30,36,0.45)' }} />
      <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: W, transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>);
}

export function Shell({ me, T, items, active, badges, go, connection, onSignOut, title, children }) {
  const { width } = useWindowDimensions(); const docked = width >= BP.desktop;
  const [open, setOpen] = useState(false); const [collapsed, setCollapsed] = useState(false);
  const expanded = docked ? !collapsed : open;
  const toggle = () => (docked ? setCollapsed((c) => !c) : setOpen((o) => !o));
  const side = (d) => <Sidebar docked={d} me={me} T={T} items={items} active={active} badges={badges} go={go} onSignOut={onSignOut} onPick={() => setOpen(false)} onClose={() => setOpen(false)} />;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Backdrop />
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {docked && !collapsed && side(true)}
        <View style={{ flex: 1 }}>
          <View style={{ height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: docked ? 24 : 12, backgroundColor: 'rgba(255,255,255,0.92)', borderBottomWidth: 1, borderBottomColor: C.line }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
              <Pressable accessibilityRole="button" accessibilityLabel={expanded ? 'Close navigation menu' : 'Open navigation menu'} accessibilityState={{ expanded }} onPress={toggle}
                style={({ hovered }) => ({ width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: hovered ? T.soft : 'transparent' })}>
                <Burger open={expanded} />
              </Pressable>
              {(!docked || collapsed) && <Logo size={30} color={T.accent} />}
              <Txt v="h3" numberOfLines={1} style={{ flexShrink: 1 }}>{title}</Txt>
            </View>
            <LiveBadge state={connection} />
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: docked ? 28 : 16, paddingBottom: 90, alignItems: 'center' }}>
            <View style={{ width: '100%', maxWidth: 1120 }}>{children}</View>
          </ScrollView>
        </View>
      </View>
      {!docked && <Drawer open={open} onClose={() => setOpen(false)}>{side(false)}</Drawer>}
    </View>);
}
