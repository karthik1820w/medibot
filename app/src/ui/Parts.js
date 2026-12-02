import React, { useRef, useState } from 'react';
import { Text, View, Pressable, ActivityIndicator, TextInput } from 'react-native';
import { C, TONES, shadow, statusTone } from './theme';

const V = {
  title: { fontSize: 26, fontWeight: '700', color: C.ink, letterSpacing: -0.2 },
  h2: { fontSize: 18, fontWeight: '700', color: C.ink },
  h3: { fontSize: 16, fontWeight: '600', color: C.ink },
  body: { fontSize: 15, color: C.ink, lineHeight: 22 },
  small: { fontSize: 13, color: C.mute, lineHeight: 19 },
  label: { fontSize: 13, fontWeight: '600', color: C.mute, marginBottom: 6 },
};
export const Txt = ({ v = 'body', style, children, ...r }) => <Text style={[V[v], style]} {...r}>{children}</Text>;

export const Card = ({ children, style, pad = 18 }) => (
  <View style={[{ backgroundColor: C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.line, padding: pad }, shadow, style]}>{children}</View>);

export const PageTitle = ({ title, subtitle, right }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, gap: 12 }}>
    <View style={{ flexShrink: 1 }}>
      <Txt v="title" accessibilityRole="header">{title}</Txt>
      {!!subtitle && <Txt v="small" style={{ marginTop: 4 }}>{subtitle}</Txt>}
    </View>
    {right ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{right}</View> : null}
  </View>);

export const Section = ({ title, hint, children, right }) => (
  <View style={{ marginBottom: 22 }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
      <View><Txt v="h2" accessibilityRole="header">{title}</Txt>{!!hint && <Txt v="small">{hint}</Txt>}</View>{right}
    </View>{children}
  </View>);

// Busy-locked: ignores second taps while the request is in flight and shows progress.
export function Button({ label, onPress, mode, variant = 'primary', small, disabled, style, grow, accessibilityLabel }) {
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const accent = mode?.accent ?? C.info;
  const solid = variant === 'primary' || variant === 'danger';
  const bg = variant === 'danger' ? C.danger : variant === 'primary' ? accent : C.surface;
  const fg = solid ? '#fff' : variant === 'dangerGhost' ? C.danger : accent;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!(disabled || busy), busy }} disabled={busy || disabled}
      onPress={async () => { if (lock.current) return; lock.current = true; setBusy(true); try { await onPress?.(); } finally { lock.current = false; setBusy(false); } }}
      style={({ pressed, hovered, focused }) => [{ minHeight: small ? 38 : 46, paddingHorizontal: small ? 14 : 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row',
        backgroundColor: bg, borderWidth: solid ? 0 : 1.5, borderColor: variant === 'dangerGhost' ? C.danger : accent, opacity: disabled ? 0.5 : pressed ? 0.85 : hovered ? 0.93 : 1,
        ...(focused ? { borderWidth: 2, borderColor: C.ink } : null), ...(grow ? { flexGrow: 1 } : null) }, style]}>
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: small ? 14 : 15, fontWeight: '700' }}>{label}</Text>}
    </Pressable>);
}

export function Field({ label, value, onChangeText, error, hint, multiline, maxLength, secure, style, ...rest }) {
  return (
    <View style={[{ marginBottom: 14 }, style]}>
      <Txt v="label">{label}</Txt>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} multiline={multiline} maxLength={maxLength} secureTextEntry={secure}
        placeholderTextColor="#74878F"
        style={{ borderWidth: 1.5, borderColor: error ? C.danger : C.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, minHeight: multiline ? 96 : 46,
          backgroundColor: C.field, color: C.ink, fontSize: 16, textAlignVertical: multiline ? 'top' : 'center' }} {...rest} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
        <Txt v="small" style={{ color: error ? C.danger : C.mute, flexShrink: 1 }} accessibilityLiveRegion="polite">{error || hint || ' '}</Txt>
        {maxLength ? <Txt v="small" style={{ marginLeft: 8 }}>{(value || '').length}/{maxLength}</Txt> : null}
      </View>
    </View>);
}

export const Badge = ({ text, tone, status }) => {
  const [fg, bg] = TONES[tone ?? statusTone[status ?? text] ?? 'neutral'];
  return <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}><Text style={{ color: fg, fontSize: 12.5, fontWeight: '700' }}>{text}</Text></View>;
};

export const Chip = ({ label, selected, onPress, mode }) => (
  <Pressable accessibilityRole="radio" accessibilityState={{ checked: !!selected }} accessibilityLabel={label} onPress={onPress}
    style={{ minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: selected ? mode.accent : C.line, backgroundColor: selected ? mode.soft : C.surface }}>
    <Text style={{ color: selected ? mode.accentDark : C.ink, fontWeight: selected ? '700' : '500', fontSize: 14 }}>{label}</Text>
  </Pressable>);

export const Banner = ({ tone = 'info', children, style }) => {
  const [fg, bg] = TONES[tone];
  return <View accessibilityRole="alert" style={[{ backgroundColor: bg, borderRadius: 10, padding: 12, borderLeftWidth: 4, borderLeftColor: fg, marginBottom: 14 }, style]}><Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>{children}</Text></View>;
};

export const Empty = ({ title, body, action }) => (
  <Card style={{ alignItems: 'center', paddingVertical: 34 }}>
    <Txt v="h3" style={{ textAlign: 'center' }}>{title}</Txt>
    {!!body && <Txt v="small" style={{ textAlign: 'center', marginTop: 6, maxWidth: 420 }}>{body}</Txt>}
    {action ? <View style={{ marginTop: 16 }}>{action}</View> : null}
  </Card>);

export const KV = ({ k, children }) => (
  <View style={{ marginBottom: 12 }}><Txt v="label" style={{ marginBottom: 2 }}>{k}</Txt>{typeof children === 'string' ? <Txt>{children}</Txt> : children}</View>);

export const Logo = ({ size = 34, color = '#0E7C86', cross = '#fff' }) => (
  <View accessibilityElementsHidden style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ position: 'absolute', width: size * 0.5, height: size * 0.14, backgroundColor: cross, borderRadius: 2 }} />
    <View style={{ position: 'absolute', width: size * 0.14, height: size * 0.5, backgroundColor: cross, borderRadius: 2 }} />
  </View>);

// Soft decorative background: layered translucent shapes, no images, works on every platform.
export const Backdrop = () => (
  <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' }}>
    <View style={{ position: 'absolute', top: -140, right: -120, width: 420, height: 420, borderRadius: 210, backgroundColor: '#CDE8E4', opacity: 0.7 }} />
    <View style={{ position: 'absolute', bottom: -160, left: -100, width: 460, height: 460, borderRadius: 230, backgroundColor: '#D5E4F4', opacity: 0.65 }} />
    <View style={{ position: 'absolute', top: '38%', right: '12%', width: 120, height: 120, borderRadius: 60, backgroundColor: '#E3F2EF', opacity: 0.9 }} />
  </View>);

const dot = { live: '#1B7F5C', reconnecting: '#B26A00', offline: '#B42318' };
export const LiveBadge = ({ state }) => (
  <View accessibilityLabel={`Connection ${state}`} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
    <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: dot[state], marginRight: 7 }} />
    <Text style={{ color: C.ink, fontSize: 13, fontWeight: '600' }}>{{ live: 'Live', reconnecting: 'Reconnecting…', offline: 'Offline' }[state]}</Text>
  </View>);
