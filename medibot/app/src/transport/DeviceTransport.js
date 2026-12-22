// Swap transports without touching screens. Both must resolve to { uid } only after the
// ESP32 reports it; saving to Firebase is a separate, backend-confirmed step.
import { call, col } from '../data/firebase';

export class CloudTransport {          // default: ESP32 -> HTTPS -> Cloud Function -> Firestore -> app
  async startScan(patientId, deviceId) { return (await call('startScanSession', { patientId, deviceId })).sessionId; }
  watch(sessionId, cb) { return col('scanSessions').doc(sessionId).onSnapshot((d) => d.exists && cb(d.data())); }
}
export class BleSetupTransport {       // optional: local Wi-Fi provisioning only; same interface shape
  async startScan() { throw new Error('BLE transport not implemented: use for provisioning, not for card data.'); }
  watch() { return () => {}; }
}
export const transport = new CloudTransport();
