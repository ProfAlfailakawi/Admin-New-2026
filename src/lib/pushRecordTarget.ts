/** The invoice or website order a tapped alert is about; '' when the link is another site's or another page's. */
export const pushRecordTarget = (rawUrl: unknown, origin: string): string => {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  try {
    const target = new URL(raw, origin);
    if (target.origin !== origin) return '';
    return (target.searchParams.get('invoice') || target.searchParams.get('order') || '').trim();
  } catch {
    return '';
  }
};
