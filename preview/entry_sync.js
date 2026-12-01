import { AppRegistry, Alert } from 'react-native';
import App from '../app/src/App';
// Test-only: auto-press the destructive/confirm button of confirmation dialogs, and log that they appeared.
window.__alerts = []; Alert.alert = (title, msg, btns) => { window.__alerts.push(title); const b = btns?.find((x) => x.style === 'destructive'); b?.onPress?.(); };
AppRegistry.registerComponent('MeditBot', () => App);
AppRegistry.runApplication('MeditBot', { rootTag: document.getElementById('root') });
