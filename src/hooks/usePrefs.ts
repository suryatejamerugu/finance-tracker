import { useSyncExternalStore } from 'react';
import { getPrefs, subscribePrefs, type Prefs } from '../lib/prefs';

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribePrefs, getPrefs);
}
