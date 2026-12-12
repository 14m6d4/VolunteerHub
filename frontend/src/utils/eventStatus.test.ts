import { describe, expect, it } from 'vitest';
import { managerStatusOf } from './eventStatus';

describe('managerStatusOf', () => {
  it.each([
    ['draft', 'pending'],
    ['pending', 'pending'],
    ['approved', 'active'],
    ['finished', 'completed'],
    ['cancelled', 'completed'],
  ])('%s -> %s', (status, expected) => {
    expect(managerStatusOf(status)).toBe(expected);
  });

  it('treats an unknown or missing status as over', () => {
    expect(managerStatusOf(undefined)).toBe('completed');
    expect(managerStatusOf('archived')).toBe('completed');
  });
});
