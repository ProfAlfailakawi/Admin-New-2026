import { describe, expect, it } from 'vitest';
import { humanMinutes } from '../lib/waitText';

describe('waiting time in words', () => {
  it.each([[0, 'أقل من دقيقة'], [1, 'دقيقة'], [2, 'دقيقتين'], [7, '7 دقائق'], [59, '59 دقيقة'], [60, 'ساعة'], [130, 'ساعتين'], [300, '5 ساعات'], [1439, '23 ساعة'], [1440, 'يوم'], [5798, '4 أيام'], [17280, '12 يوم'], [NaN, 'أقل من دقيقة'], [-5, 'أقل من دقيقة']])('%s -> %s', (m, t) => {
    expect(humanMinutes(m as number)).toBe(t);
  });
});
