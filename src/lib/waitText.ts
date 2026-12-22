/** مدة مقروءة: «٤ أيام» بدل «٥٧٩٨ دقيقة». الأرقام نفسها، وصياغة العدد العربية فقط. */
const count = (n: number, one: string, two: string, few: string, many: string): string =>
  n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`;

export function humanMinutes(minutes: number): string {
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  if (m < 60) return m === 0 ? 'أقل من دقيقة' : count(m, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');
  const h = Math.floor(m / 60);
  if (h < 24) return count(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  return count(Math.floor(h / 24), 'يوم', 'يومين', 'أيام', 'يوم');
}
