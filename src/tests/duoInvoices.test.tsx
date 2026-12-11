// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useRowWindow } from '../lib/useRowWindow';
import { DuoBookPane, DuoStandBoard } from '../components/InvoiceDuo';

afterEach(cleanup);

describe('useRowWindow', () => {
  it('draws a page at a time and starts over for a new search', () => {
    const { result, rerender } = renderHook(({ total, key }) => useRowWindow(total, key), { initialProps: { total: 661, key: 'all' } });
    expect(result.current).toMatchObject({ limit: 30, hidden: 631 });
    act(() => result.current.more());
    expect(result.current).toMatchObject({ limit: 60, hidden: 601 });
    rerender({ total: 661, key: 'month' });
    expect(result.current.limit).toBe(30);
    rerender({ total: 12, key: 'month' });
    expect(result.current.hidden).toBe(0);
  });
});

describe('invoice log on iPhone Duo', () => {
  it('the second page shows the chosen invoice and closes', () => {
    const close = vi.fn();
    const { rerender } = render(<DuoBookPane paneKey={null} onClose={close}>x</DuoBookPane>);
    expect(screen.queryByTestId('invoice-book')).toBeNull();
    rerender(<DuoBookPane paneKey="1" title="فاتورة #1" onClose={close}>التفاصيل</DuoBookPane>);
    expect(screen.getByTestId('invoice-book').textContent).toContain('التفاصيل');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(close).toHaveBeenCalled();
  });

  it('the standing board steps through the deliveries it is given', () => {
    const delivery = (id: string) => ({ id, customer: `عميل ${id}`, time: '', area: '', lines: [{ quantity: 2, name: 'مجبوس' }] });
    render(<DuoStandBoard deliveries={[delivery('a'), delivery('b')]} startId={null} onLeave={() => {}} />);
    expect(screen.getByText('عميل a')).toBeTruthy();
    fireEvent.click(screen.getByText('التالي'));
    expect(screen.getByText('عميل b')).toBeTruthy();
  });
});
