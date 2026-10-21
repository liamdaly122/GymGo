import { useSyncExternalStore } from 'react';
import type { Holiday } from '@/domain/holidays';
import { storedHolidays, subscribeHolidays } from '@/lib/holidays';

/**
 * The holidays set on Plan, live. Every query built on the schedule takes
 * them as a dependency, as it takes `useToday`, so setting or ending a
 * holiday redraws the calendar at once.
 */
export function useHolidays(): Holiday[] {
  return useSyncExternalStore(subscribeHolidays, storedHolidays);
}
