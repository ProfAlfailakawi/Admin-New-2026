// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../firebase', () => ({ db: {}, auth: { currentUser: null } }));
vi.mock('firebase/firestore', async (real) => ({ ...(await real<any>()), collection: vi.fn(), doc: vi.fn(), onSnapshot: () => () => {}, setDoc: vi.fn() }));
import ReportsPage from '../components/ReportsPage';

beforeAll(() => {
  window.matchMedia ||= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as any;
  (globalThis as any).IntersectionObserver ||= class { observe() {} unobserve() {} disconnect() {} };
  (globalThis as any).ResizeObserver ||= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ||= () => {};
});
afterEach(cleanup);

const now = new Date().toISOString();
const sale = (id: string, customerName: string, extra = {}) => ({
  id, customerName, customerPhone: '55500000', date: now, createdAt: now, totalAmount: 10, total: 10, paymentStatus: 'paid', status: 'تم الدفع',
  items: [{ productId: 'p1', name: 'مجبوس', quantity: 1, price: 10 }], ...extra,
});
const ORDER = 'ORD-1798026333221-MBJ8';
const data: any = {
  invoices: [sale('INV-5159', 'عميل الفاتورة'), sale(ORDER, 'عميل الموقع', { isORDOrder: true })],
  orders: [], customers: [], products: [{ id: 'p1', name: 'مجبوس', price: 10 }], suppliers: [], expenses: [],
};
const page = (props = {}) => <ReportsPage data={data} setData={vi.fn()} defaultTab="invoices" onClearDeepLink={() => {}} {...props} />;

describe('المبيعات', () => {
  it('the owner filters one list by source', () => {
    render(page());
    expect(screen.getByText('عميل الفاتورة')).toBeTruthy();
    expect(screen.getByText('عميل الموقع')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^طلبات الموقع/ }));
    expect(screen.queryByText('عميل الفاتورة')).toBeNull();
    expect(screen.getByText('عميل الموقع')).toBeTruthy();
  });

  it('a partner sees everything in one list, with no source buttons', () => {
    render(page({ isPartner: true }));
    expect(screen.queryByRole('group', { name: 'مصدر المبيعات' })).toBeNull();
    expect(screen.getByText('عميل الفاتورة')).toBeTruthy();
    expect(screen.getByText('عميل الموقع')).toBeTruthy();
  });

  for (const isPartner of [false, true]) {
    it(`a tapped ORD alert opens that order's details (${isPartner ? 'partner' : 'owner'})`, async () => {
      const { container } = render(page({ isPartner, deepLinkData: { tab: 'invoices', search: ORDER, fullId: ORDER, openInvoice: true } }));
      await waitFor(() => {
        const row = container.querySelector(`[id="inv-row-${ORDER}"]`);
        expect(row?.querySelector('.sale__row')?.getAttribute('aria-expanded')).toBe('true');
        expect(row?.querySelector('.sale-detail')).toBeTruthy();
      });
    });
  }
});
