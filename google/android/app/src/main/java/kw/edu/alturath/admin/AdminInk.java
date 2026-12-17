package kw.edu.alturath.admin;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;

/**
 * The ledger's hand-drawn parts. Each is drawn as a mask; the layout tints it, so the launcher picks the day or night ink
 * itself and a picture never stays in yesterday's colours.
 */
final class AdminInk {
    private AdminInk() {}

    private static float dp(Context context) {
        // Capped: a widget's pictures travel between processes.
        return Math.min(context.getResources().getDisplayMetrics().density, 3f);
    }

    private static Paint pen(float width) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(0xFFFFFFFF);
        paint.setStrokeWidth(width);
        paint.setStrokeCap(Paint.Cap.ROUND);
        return paint;
    }

    /** Counting by hand: four strokes and a fifth across them, right to left; above {@code limit} the rest is a «+». */
    static Bitmap tally(Context context, int count, int limit, int widthDp) {
        float d = dp(context);
        Bitmap out = Bitmap.createBitmap((int) (widthDp * d), (int) (16 * d), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = pen(1.7f * d);
        float h = out.getHeight(), step = 4.6f * d, x = out.getWidth() - 1.5f * d;
        int drawn = Math.min(count, limit), left = drawn, n = 0;
        while (left > 0 && x > 16 * d) {
            int group = Math.min(5, left);
            float start = x;
            for (int i = 0; i < Math.min(4, group); i++) {
                // A hand is never quite upright.
                float lean = ((n + i) % 3 - 1) * 0.9f * d;
                canvas.drawLine(x + lean, 1.5f * d, x - lean, h - 1.5f * d, paint);
                x -= step;
            }
            if (group == 5) canvas.drawLine(start + 2.5f * d, h * 0.72f, x + 2 * d, h * 0.24f, paint);
            x -= 7 * d;
            left -= group;
            n += group;
        }
        if (count > n) {
            paint.setTextSize(h);
            paint.setTypeface(Typeface.DEFAULT_BOLD);
            paint.setTextAlign(Paint.Align.CENTER);
            canvas.drawText("+", Math.max(5 * d, x - 2 * d), h * 0.85f, paint);
        }
        return out;
    }

    /** The rubber stamp: the state in a word, pressed a little askew. */
    static Bitmap stamp(Context context, String word) {
        float d = dp(context);
        Paint text = pen(0);
        text.setTextSize(12 * d);
        text.setTypeface(Typeface.DEFAULT_BOLD);
        text.setTextAlign(Paint.Align.CENTER);
        float w = text.measureText(word) + 24 * d, h = 28 * d;
        Bitmap out = Bitmap.createBitmap((int) (w + 6 * d), (int) (h + 12 * d), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        canvas.rotate(-7, out.getWidth() / 2f, out.getHeight() / 2f);
        RectF box = new RectF((out.getWidth() - w) / 2, (out.getHeight() - h) / 2, (out.getWidth() + w) / 2, (out.getHeight() + h) / 2);
        Paint line = pen(0.8f * d);
        line.setStyle(Paint.Style.STROKE);
        line.setAlpha(140);
        canvas.drawRoundRect(box, 7 * d, 7 * d, line);
        line.setAlpha(255);
        line.setStrokeWidth(1.6f * d);
        box.inset(2.8f * d, 2.8f * d);
        canvas.drawRoundRect(box, 5 * d, 5 * d, line);
        canvas.drawText(word, out.getWidth() / 2f, out.getHeight() / 2f + 4.3f * d, text);
        return out;
    }

    /**
     * The same weekday in the four weeks before, then today, left to right. {@code todayOnly} picks which columns this mask
     * holds, so the two can be tinted apart.
     */
    static Bitmap columns(Context context, int[] past, int today, boolean todayOnly) {
        float d = dp(context);
        Bitmap out = Bitmap.createBitmap((int) (118 * d), (int) (74 * d), Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        int top = Math.max(1, today);
        for (int n : past) top = Math.max(top, n);
        Paint paint = pen(0);
        paint.setTextAlign(Paint.Align.CENTER);
        for (int i = 0; i <= past.length; i++) {
            boolean last = i == past.length;
            if (last != todayOnly) continue;
            int n = last ? today : past[i];
            float x = (11 + i * 24) * d, base = 60 * d, height = Math.max(2 * d, 44 * d * n / top);
            canvas.drawRoundRect(new RectF(x - 7 * d, base - height, x + 7 * d, base), 1.5f * d, 1.5f * d, paint);
            paint.setTextSize(10 * d);
            canvas.drawText(String.valueOf(n), x, base - height - 3 * d, paint);
            paint.setTextSize(9 * d);
            canvas.drawText(last ? "اليوم" : "−" + (past.length - i), x, 72 * d, paint);
        }
        return out;
    }
}
