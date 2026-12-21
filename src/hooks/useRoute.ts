import { useSyncExternalStore } from 'react';
import { getRoute, subscribeRoute, type Route } from '../lib/router';

export function useRoute(): Route {
  return useSyncExternalStore(subscribeRoute, getRoute);
}
