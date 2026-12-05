import { AppRegistry } from 'react-native';
import App from '../app/src/App';
AppRegistry.registerComponent('MeditBot', () => App);
AppRegistry.runApplication('MeditBot', { rootTag: document.getElementById('root') });
