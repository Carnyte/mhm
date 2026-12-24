// A notification about background clipping while FicShelf is off screen: only when the user allowed notifications already (it
// never asks), on the device alone. A tap opens the Clipping screen (src/app/_layout.tsx).

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

export async function notifyClipping(title: string, body: string) {
  if (Platform.OS === 'web') return;
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    await Notifications.scheduleNotificationAsync({ content: { title, body, data: { screen: 'clips' } }, trigger: null });
  } catch {
    /* The Clipping screen says the same. */
  }
}
