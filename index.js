/**
 * @format
 */
import 'react-native-reanimated';
import { AppRegistry } from 'react-native';
import messaging from '@react-native-firebase/messaging';
import App from './src/App';
import { recordPushNotification } from './src/services/pushNotificationService';
import { name as appName } from './app.json';

// Background inbox capture runs even when the React tree is not mounted.
messaging().setBackgroundMessageHandler(recordPushNotification);

AppRegistry.registerComponent(appName, () => App);
