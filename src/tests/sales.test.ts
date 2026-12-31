import { describe, it, expect } from 'vitest';
import { isCountedSale, saleDayLabel, saleNumber, saleOrderId, saleSource, saleStatus } from '../lib/sales';
import { pushRecordTarget } from '../lib/pushRecordTarget';

describe('one list, two sources', () => {
  it('tells our invoices from website orders, converted ones included', () => {
    expect(saleSource({ id: 'INV-5159' })).toBe('ours');
    expect(saleSource({ id: 'ORD-1798026333221-MBJ8' })).toBe('site');
    expect(saleSource({ id: 'INV-5160', linkedOrderId: 'ORD-1-Q4IS' })).toBe('site');
    expect(saleOrderId({ id: 'INV-5160', linkedOrderId: 'ORD-1-Q4IS' })).toBe('ORD-1-Q4IS');
    expect(saleOrderId({ id: 'INV-5159' })).toBe('');
    expect(saleNumber({ id: 'ORD-1798026333221-MBJ8' })).toBe('ORD-MBJ8');
    expect(saleNumber({ id: 'INV-5159' })).toBe('INV-5159');
  });

  it('uses the same payment words for both', () => {
    for (const id of ['INV-1', 'ORD-1']) {
      expect(saleStatus({ id, paymentStatus: 'paid' }).label).toBe('مدفوع');
      expect(saleStatus({ id, status: 'تم الدفع بنجاح' }).label).toBe('مدفوع');
      expect(saleStatus({ id, status: 'بانتظار الدفع', paymentStatus: 'pending' }).label).toBe('بانتظار الدفع');
      expect(saleStatus({ id, status: 'فشل في عملية الدفع', paymentStatus: 'failed' }).label).toBe('فشل الدفع');
      expect(saleStatus({ id, status: 'ملغي' }).label).toBe('ملغي');
      expect(saleStatus({ id, status: 'ملغي - انتهى وقت القطية' }).label).toBe('انتهى وقت القطية');
      expect(saleStatus({ id, status: 'قيد تجميع القطية', paymentStatus: 'pending' }).label).toBe('قطية جارية');
    }
  });

  it('counts paid sales only', () => {
    expect(isCountedSale({ paymentStatus: 'paid' })).toBe(true);
    expect(isCountedSale({ status: 'جديد' })).toBe(true); // older records without a payment status
    expect(isCountedSale({ paymentStatus: 'pending' })).toBe(false);
    expect(isCountedSale({ status: 'ملغي' })).toBe(false);
    expect(isCountedSale({ paymentStatus: 'paid', status: 'قيد تجميع القطية' })).toBe(false);
  });

  it('names the days in Kuwait time', () => {
    const now = new Date('2026-12-31T00:30:00+03:00');
    expect(saleDayLabel('2026-12-31', now)).toBe('اليوم');
    expect(saleDayLabel('2026-12-30', now)).toBe('أمس');
    expect(saleDayLabel('2026-12-27', now)).toBe('الأحد 27 ديسمبر');
    expect(saleDayLabel('2025-01-01', now)).toBe('الأربعاء 1 يناير 2025');
    expect(saleDayLabel('', now)).toBe('بدون تاريخ');
  });
});

describe('a tapped payment alert opens its record', () => {
  const origin = 'https://admin.alturathkw.shop';
  it('for an invoice and for a website order alike', () => {
    expect(pushRecordTarget('/?invoice=INV-5159', origin)).toBe('INV-5159');
    expect(pushRecordTarget('/?order=ORD-1798026333221-MBJ8', origin)).toBe('ORD-1798026333221-MBJ8');
    expect(pushRecordTarget(`${origin}/?order=ORD-1-Q4IS`, origin)).toBe('ORD-1-Q4IS');
  });
  it('and nothing else', () => {
    expect(pushRecordTarget('https://example.com/?order=ORD-1', origin)).toBe('');
    expect(pushRecordTarget('/?page=whatsapp-support&phone=5', origin)).toBe('');
    expect(pushRecordTarget('', origin)).toBe('');
    expect(pushRecordTarget('http://[', origin)).toBe('');
  });
});
