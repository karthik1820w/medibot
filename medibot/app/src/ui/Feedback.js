// In-app confirmation / password / toast layer. (RN's Alert does nothing on the web, so desktop needs this.)
import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Card, Txt, Button, Field } from './Parts';
import { C, TONES } from './theme';

const Ctx = createContext(null); export const useFeedback = () => useContext(Ctx);

export function FeedbackProvider({ mode, children }) {
  const [dlg, setDlg] = useState(null); const [toast, setToast] = useState(null); const [pw, setPw] = useState(''); const timer = useRef(null);
  const api = useMemo(() => ({
    confirm: (o) => new Promise((res) => setDlg({ kind: 'confirm', ...o, res })),
    askPassword: (o = {}) => new Promise((res) => { setPw(''); setDlg({ kind: 'password', ...o, res }); }),
    notify: (text, tone = 'ok') => { setToast({ text, tone }); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(null), 5000); },
  }), []);
  const close = (v) => { dlg?.res(v); setDlg(null); };
  return (
    <Ctx.Provider value={api}>
      <View style={{ flex: 1 }}>
        {children}
        {toast && <View pointerEvents="none" style={{ position: 'absolute', bottom: 22, left: 0, right: 0, alignItems: 'center', zIndex: 90 }}>
          <View accessibilityRole="alert" style={{ backgroundColor: C.ink, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 18, maxWidth: '92%', borderLeftWidth: 5, borderLeftColor: TONES[toast.tone][0] }}>
            <Text style={{ color: '#fff', fontSize: 14.5 }}>{toast.text}</Text></View></View>}
        {dlg && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100, backgroundColor: 'rgba(10,30,36,0.5)', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <Card style={{ width: '100%', maxWidth: 440 }} pad={22}>
            <View accessibilityRole="alert">
              <Txt v="h2" accessibilityRole="header">{dlg.title ?? (dlg.kind === 'password' ? 'Confirm it’s you' : 'Are you sure?')}</Txt>
              {!!dlg.body && <Txt v="small" style={{ marginTop: 6, marginBottom: 4 }}>{dlg.body}</Txt>}
              {dlg.kind === 'password' && <Field label="Password" value={pw} onChangeText={setPw} secure autoFocus style={{ marginTop: 14, marginBottom: 0 }} hint="Needed for security-sensitive actions." onSubmitEditing={() => pw && close(pw)} />}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
              <Button label="Cancel" variant="secondary" mode={mode} onPress={() => close(dlg.kind === 'password' ? null : false)} />
              <Button label={dlg.confirmLabel ?? (dlg.kind === 'password' ? 'Continue' : 'Confirm')} variant={dlg.danger ? 'danger' : 'primary'} mode={mode} disabled={dlg.kind === 'password' && !pw}
                onPress={() => close(dlg.kind === 'password' ? pw : true)} />
            </View>
          </Card></View>}
      </View>
    </Ctx.Provider>);
}
