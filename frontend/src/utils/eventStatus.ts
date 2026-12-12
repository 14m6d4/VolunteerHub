import type { ManagerEventStatus } from '../types/event';

/**
 * An event's lifecycle (backend `events.status`) as the status the manager
 * dashboard and profile pages show: not yet live, live, or over.
 */
export function managerStatusOf(status: string | undefined): ManagerEventStatus {
  if (status === 'pending' || status === 'draft') return 'pending';
  if (status === 'approved') return 'active';
  return 'completed';
}
