import database from '@react-native-firebase/database';
import { beginScan } from '../data/firebase';

export class RtdbTransport {
  async startScan(patientId, deviceId, purpose) {
    return beginScan(patientId, deviceId, purpose);
  }

  watch(sessionId, onValue, onError) {
    const ref = database().ref(`scanSessions/${sessionId}`);
    const handler = (snapshot) => {
      if (snapshot.exists()) onValue(snapshot.val());
    };
    ref.on('value', handler, onError);
    return () => ref.off('value', handler);
  }
}

export const transport = new RtdbTransport();
