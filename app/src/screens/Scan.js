import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { call } from '../data/firebase';
import { useQuery, useTick, useReaderHeartbeats, patientsQuery, cardsQuery, devicesQuery, allCardsQuery, isOnline, byName } from '../data/live';
import { transport } from '../transport/DeviceTransport';
import { explain } from '../data/errors';
import { normalizeCardUid } from '../data/cardUid';
import { isMedicationDue, medicationScheduleLabel } from '../data/medicationSchedule';
import { Card, Txt, Button, Chip, Badge, Banner, Empty, PageTitle, Section } from '../ui/Parts';
import { useFeedback } from '../ui/Feedback';

// Admins register one card per patient; patients verify their card before intake.
export function ScanScreen({ me, T, go, patientId: initial }) {
  useTick();
  const isAdmin = me.role === 'admin';
  const { confirm: confirmAction, notify } = useFeedback();
  const pats = useQuery(() => patientsQuery(me.uid, me.role), [me.uid, me.role]); const devs = useQuery(() => devicesQuery(me.role), [me.role]);
  const heartbeats = useReaderHeartbeats(devs.docs, !isAdmin);
  const { docs: allCards, loading: cardsLoading, error: cardsError } = useQuery(allCardsQuery, [], { skip: !isAdmin });
  const [pid, setPid] = useState(initial ?? null); const [did, setDid] = useState(null); const [sess, setSess] = useState(null); const [s, setS] = useState(null); const [msg, setMsg] = useState(null); const [loggedIntakes, setLoggedIntakes] = useState([]); const [scanCheck, setScanCheck] = useState(null);
  const allPatients = pats.docs; const patients = allPatients.filter((p) => !p.archived).sort(byName); const patient = patients.find((p) => p.id === pid) ?? (!isAdmin ? patients[0] : null);
  const userCardState = useQuery(() => !isAdmin && patient ? cardsQuery(me.uid, me.role, patient.id) : null, [me.uid, me.role, patient?.id], { skip: isAdmin || !patient });
  useEffect(() => {
    if (!sess) return undefined;
    return transport.watch(sess, setS, (error) => {
      setS(null);
      setSess(null);
      setMsg({ tone: 'danger', text: explain(error) });
    });
  }, [sess]);
  const activeCards = allCards.filter((card) => card.status === 'active' && card.patientId);
  const assignedPatientIds = new Set(activeCards.map((card) => card.patientId));
  const waitingPatients = cardsError ? [] : patients.filter((p) => !assignedPatientIds.has(p.id));
  const activeUserCards = userCardState.docs.filter((card) => card.status === 'active');
  useEffect(() => {
    if (isAdmin || s?.status !== 'uid_received') {
      setScanCheck(null);
      return undefined;
    }
    const uid = normalizeCardUid(s.uid);
    if (!uid) {
      setScanCheck({ status: 'unreadable' });
      return undefined;
    }
    if (activeUserCards.some((card) => card.id === uid)) {
      setScanCheck({ status: 'matched' });
      return undefined;
    }
    let active = true;
    setScanCheck({ status: 'checking' });
    call('isCardRegistered', { uid }).then(({ registered }) => {
      if (active) setScanCheck({ status: registered ? 'mismatch' : 'unknown' });
    }).catch(() => {
      if (active) setScanCheck({ status: 'error' });
    });
    return () => { active = false; };
  }, [isAdmin, s?.status, s?.uid, userCardState.docs]);
  const readerDocs = isAdmin ? devs.docs : devs.docs.map((d) => ({ ...d, lastSeenAt: heartbeats.lastSeenAt[d.id] }));
  const online = readerDocs.filter((d) => d.status === 'active' && isOnline(d)); const device = online.find((d) => d.id === did) ?? online[0];
  const reset = () => { setSess(null); setS(null); setMsg(null); setLoggedIntakes([]); setScanCheck(null); };
  const deregister = async (card) => {
    const patientName = allPatients.find((p) => p.id === card.patientId)?.name ?? 'this patient';
    const accepted = await confirmAction({
      title: `Deregister card …${card.id.slice(-4)}?`,
      body: `This removes the card assignment from ${patientName}. The card can then be assigned to another patient.`,
      confirmLabel: 'Deregister card',
      danger: true,
    });
    if (!accepted) return;
    try {
      await call('deactivateCard', { uid: card.id, expectedVersion: card.version });
      notify('Card deregistered and available for reassignment.');
    } catch (error) {
      notify(explain(error), 'danger');
    }
  };
  const expiry = typeof s?.expiresAt === 'number' ? s.expiresAt : s?.expiresAt?.toMillis?.();
  const expired = s?.status === 'waiting' && expiry <= Date.now();
  const start = async () => { setMsg(null); setS(null); try { setSess(await transport.startScan(patient.id, device.id, 'registration')); } catch (e) { setMsg({ tone: 'danger', text: explain(e) }); } };
  const confirm = async () => {
    try { const r = await call('confirmCardRegistration', { sessionId: sess }); setMsg({ tone: 'ok', text: r.status === 'pending' ? 'Card saved. It will work once an admin approves it.' : 'Card registered and confirmed.' }); }
    catch (e) { setMsg({ tone: 'danger', text: e.message === 'This patient already has an RFID card assigned.' ? e.message : explain(e) }); }
  };
  if (!pats.loading && patients.length === 0 && !isAdmin) return <><PageTitle title="Scan RFID Card" /><Empty title="Set up your profile first" body="A card is linked to your patient profile, so set it up before scanning." action={<Button label="Set up my profile" mode={T} onPress={() => go('patientEdit')} />} /></>;
  if (!isAdmin) {
    const startUserScan = async () => {
      setSess(null);
      setMsg(null); setS(null);
      setScanCheck(null);
      setLoggedIntakes([]);
      if (!patient) {
        setMsg({ tone: 'danger', text: 'Your patient profile could not be loaded. Please try again or contact an administrator.' });
        return;
      }
      if (userCardState.loading) {
        setMsg({ tone: 'warn', text: 'Your card assignment is still loading. Please try again shortly.' });
        return;
      }
      if (userCardState.error) {
        setMsg({ tone: 'danger', text: explain(userCardState.error) });
        return;
      }
      if (!activeUserCards.length) {
        setMsg({ tone: 'warn', text: 'No card is registered to your profile. Ask an administrator to register one.' });
        return;
      }
      if (devs.error) {
        setMsg({ tone: 'danger', text: explain(devs.error) });
        return;
      }
      if (heartbeats.error) {
        setMsg({ tone: 'danger', text: explain(heartbeats.error) });
        return;
      }
      if (heartbeats.loading) {
        setMsg({ tone: 'warn', text: 'Reader availability is still loading. Please try again shortly.' });
        return;
      }
      if (!device) {
        setMsg({ tone: 'warn', text: 'No RFID reader is online. Please contact an administrator and try again when it is available.' });
        return;
      }
      try { setSess(await transport.startScan(patient.id, device.id, 'intake')); }
      catch (e) { setMsg({ tone: 'danger', text: explain(e) }); }
    };
    const recordIntake = async (medicationIndex) => {
      try {
        const result = await call('recordMedicationIntake', { sessionId: sess, medicationIndex: String(medicationIndex) });
        setLoggedIntakes((current) => [...current, medicationIndex]);
        setMsg({ tone: 'ok', text: `Intake recorded for ${patient.medications[medicationIndex].name}.` });
        return result;
      } catch (e) {
        if (e.code === 'already-taken') {
          notify('You have already taken this medicine. You cannot take this dose again.', 'warn');
          setMsg({ tone: 'warn', text: 'This scheduled dose has already been recorded.' });
          return null;
        }
        setMsg({ tone: 'danger', text: e.code === 'permission-denied' ? 'Card not registered under your name. Please tap the card assigned to you.' : explain(e) });
        return null;
      }
    };
    return (
      <View>
        <PageTitle title="Scan RFID Card" subtitle="Start a short session, then tap the card assigned to your profile." />
        <Card style={{ marginBottom: 14 }}>
          <Txt v="h2" style={{ marginBottom: 8 }}>Your card</Txt>
          {userCardState.error ? <Banner tone="danger">{explain(userCardState.error)}</Banner> : userCardState.loading ? <Txt v="small">Loading card assignment…</Txt> : activeUserCards.length === 0
            ? <Banner tone="warn">No active card is registered to your profile. Ask an admin to assign one.</Banner>
            : activeUserCards.map((card) => <Txt key={card.id}>Active card ending in {card.id.slice(-4)}</Txt>)}
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 8 }}>Medicine intake</Txt>
          <Button label="Start Intake Scan" mode={T} onPress={startUserScan} />
          {(devs.loading || heartbeats.loading) && <Txt v="small" style={{ marginTop: 8 }}>Checking reader availability…</Txt>}
          {!!devs.error && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>{explain(devs.error)}</Banner>}
          {!!heartbeats.error && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>{explain(heartbeats.error)}</Banner>}
          {!devs.error && !heartbeats.error && !devs.loading && !heartbeats.loading && !device && <Banner tone="warn" style={{ marginTop: 12, marginBottom: 0 }}>No RFID reader is online. You can retry this scan when a reader is available.</Banner>}
          {s?.status === 'waiting' && !expired && <Banner tone="info" style={{ marginTop: 12, marginBottom: 0 }}>Session started. Tap the card assigned to your profile within 60 seconds.</Banner>}
          {expired && <Banner tone="warn" style={{ marginTop: 12, marginBottom: 0 }}>The session timed out. Start another session and try again.</Banner>}
          {s?.status === 'superseded' && <Banner tone="warn" style={{ marginTop: 12, marginBottom: 0 }}>This session was replaced. Start another session.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'checking' && <Banner tone="info" style={{ marginTop: 12, marginBottom: 0 }}>Checking this card against your account…</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'matched' && <Banner tone="ok" style={{ marginTop: 12, marginBottom: 0 }}>Card verified. Choose a medicine to confirm its intake.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'mismatch' && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>Card not registered under your name. Please tap the card assigned to you.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'unknown' && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>This card is not registered. Please ask an administrator to register it.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'unreadable' && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>This card could not be read. Tap the card again or start another scan.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'error' && <Banner tone="danger" style={{ marginTop: 12, marginBottom: 0 }}>We couldn’t verify this card. Please retry the scan.</Banner>}
          {s?.status === 'uid_received' && scanCheck?.status === 'matched' && (
            <View style={{ marginTop: 12, gap: 10 }}>
              {!patient.medications?.length ? <Txt v="small">No medicines are recorded on your profile.</Txt> : patient.medications.map((medication, index) => {
                const due = isMedicationDue(medication);
                const logged = loggedIntakes.includes(index);
                return (
                  <Card key={`${index}-${medication.name}`} pad={12}>
                    <Txt v="h3">{medication.name}</Txt>
                    {!!medication.dosage && <Txt v="small">{medication.dosage}</Txt>}
                    <Txt v="small">{medicationScheduleLabel(medication)} · starts {medication.startDate ?? 'on registration'} · {medication.scheduledTime}</Txt>
                    {!medication.scheduledTime
                      ? <Txt v="small">Schedule missing. Ask an admin to update your prescription.</Txt>
                      : <Txt v="small">{due ? 'This dose is due now.' : 'This medicine is not due now; early intake cannot be logged.'}</Txt>}
                    <View style={{ marginTop: 8, alignSelf: 'flex-start' }}>
                      <Button label={logged ? 'Intake recorded' : 'Confirm intake'} small mode={T} disabled={!due || logged} onPress={() => recordIntake(index)} />
                    </View>
                  </Card>);
              })}
            </View>)}
          {!!msg && <Banner tone={msg.tone} style={{ marginTop: 12, marginBottom: 0 }}>{msg.text}</Banner>}
          <Txt v="small" style={{ marginTop: 12 }}>Only an admin can register or deregister cards. Intake logging is not a medical safety interlock, and scheduled times use this phone’s clock.</Txt>
        </Card>
      </View>);
  }
  const done = msg?.tone === 'ok' || s?.status === 'duplicate';
  return (
    <View>
      <PageTitle title={isAdmin ? 'Register RFID Card' : 'Scan RFID Card'} subtitle={isAdmin ? 'Select a patient, then scan and register their card.' : 'Tap the card assigned to you to verify it before medicine intake.'} />
      {isAdmin && (
        <>
          <Section title="Registered cards" hint={cardsError ? 'Unavailable' : `${activeCards.length} assigned`}>
            {cardsError ? <Banner tone="danger">{explain(cardsError)}</Banner> : cardsLoading ? <Txt v="small">Loading cards…</Txt> : activeCards.length === 0 ? <Empty title="No cards assigned yet" /> : activeCards.map((card) => {
              const cardPatient = allPatients.find((p) => p.id === card.patientId);
              return (
                <Card key={card.id} style={{ marginBottom: 10 }} pad={14}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <View>
                      <Txt v="h3">{cardPatient?.name ?? 'Unknown patient'}{cardPatient?.archived ? ' · Archived' : ''}</Txt>
                      <Txt v="small">{cardPatient?.patientCode ?? card.patientId} · Card …{card.id.slice(-4)}</Txt>
                    </View>
                    <Button label="Deregister" small variant="dangerGhost" mode={T} onPress={() => deregister(card)} />
                  </View>
                </Card>);
            })}
          </Section>
          <Section title="Patients without an active card" hint={cardsError ? 'Unavailable' : `${waitingPatients.length} waiting`}>
            {cardsError ? null : cardsLoading ? <Txt v="small">Loading patients…</Txt> : waitingPatients.length === 0 ? <Empty title="All active patients have a card" /> : waitingPatients.map((p) => (
              <Card key={p.id} style={{ marginBottom: 10 }} pad={14}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <View><Txt v="h3">{p.name}</Txt><Txt v="small">{p.patientCode}</Txt></View>
                  <Button label="Register RFID card" small mode={T} onPress={() => { setPid(p.id); reset(); }} />
                </View>
              </Card>))}
          </Section>
        </>
      )}
      <View style={{ maxWidth: 760, gap: 18 }}>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>1. Choose a patient</Txt>
          {cardsError ? <Banner tone="danger">Card assignments could not be loaded. Retry after checking your connection.</Banner>
            : cardsLoading ? <Txt v="small">Loading card assignments…</Txt>
              : waitingPatients.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{waitingPatients.map((p) => <Chip key={p.id} mode={T} label={`${p.name} · ${p.patientCode}`} selected={pid === p.id} onPress={() => { setPid(p.id); reset(); }} />)}</View>
                : <Txt v="small">Every active patient already has a card. Deregister a card before assigning a replacement.</Txt>}
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>2. Reader</Txt>
          {online.length === 0 ? <Banner tone="warn" style={{ marginBottom: 0 }}>No reader is online. Scanning is unavailable. Check the reader’s power and Wi-Fi, then wait a few seconds. This page updates by itself.</Banner> : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{online.map((d) => <Chip key={d.id} mode={T} label={`${d.name} · online`} selected={device?.id === d.id} onPress={() => { setDid(d.id); reset(); }} />)}</View>)}
        </Card>
        <Card>
          <Txt v="h2" style={{ marginBottom: 12 }}>3. Scan and confirm</Txt>
          {!sess && <Button label="Start card scan" mode={T} disabled={!patient || cardsLoading || !!cardsError || assignedPatientIds.has(patient.id) || !device} onPress={start} />}
          {patient && assignedPatientIds.has(patient.id) && <Txt v="small">This patient already has a card. Deregister it before registering a replacement.</Txt>}
          {!patient && <Txt v="small" style={{ marginTop: 8 }}>Choose a patient to continue.</Txt>}
          {s?.status === 'waiting' && !expired && <Banner tone="info" style={{ marginBottom: 0 }}>Hold the card to the reader… you have 60 seconds.</Banner>}
          {expired && <Banner tone="warn" style={{ marginBottom: 0 }}>This scan timed out. Start another scan and try again.</Banner>}
          {s?.status === 'superseded' && <Banner tone="warn" style={{ marginBottom: 0 }}>Another scan was started for this reader. Start a new scan if you still need to register this card.</Banner>}
          {s?.status === 'uid_received' && !done && (
            <View style={{ gap: 12 }}>
              <Banner tone="info" style={{ marginBottom: 0 }}>The reader sent card <Txt style={{ fontWeight: '700' }}>{s.uid}</Txt> (not saved yet).{s.alreadyRegistered ? ' This card looks already registered.' : ''}</Banner>
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}><Button label="Confirm and save" mode={T} onPress={confirm} /><Button label="Cancel" variant="secondary" mode={T} onPress={reset} /></View>
            </View>)}
          {!!msg && <Banner tone={msg.tone} style={{ marginTop: 12, marginBottom: 0 }}>{msg.text}</Banner>}
          {(done || expired || s?.status === 'superseded' || msg?.tone === 'danger') && <View style={{ marginTop: 12 }}><Button label="Scan another card" variant="secondary" mode={T} onPress={reset} /></View>}
        </Card>
      </View>
    </View>);
}
