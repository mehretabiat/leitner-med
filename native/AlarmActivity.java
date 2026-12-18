package ir.leitner.medvocab;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Full-screen alarm page shown over the lock screen. */
public class AlarmActivity extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        int pad = dp(28);
        root.setPadding(pad, pad, pad, pad);
        GradientDrawable bg = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] { 0xFF14B8A6, 0xFF0F766E });
        root.setBackground(bg);

        TextView icon = text("📚", 72, false);
        TextView title = text("وقت مرور لایتنر", 28, true);
        TextView body = text(AlarmScheduler.bodyText(this), 18, false);
        body.setAlpha(0.9f);
        root.addView(icon);
        root.addView(title);
        root.addView(body);
        View space = new View(this);
        root.addView(space, new LinearLayout.LayoutParams(1, dp(36)));

        root.addView(button("شروع مرور", 0xFFFFFFFF, 0xFF0F766E, v -> {
            AlarmScheduler.stop(this);
            Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            startActivity(i);
            finish();
        }));
        root.addView(button("۱۰ دقیقه بعد", 0x33FFFFFF, 0xFFFFFFFF, v -> {
            AlarmScheduler.stop(this);
            AlarmScheduler.snooze(this, 10 * 60 * 1000L);
            finish();
        }));
        root.addView(button("بستن", 0x00000000, 0xFFFFFFFF, v -> {
            AlarmScheduler.stop(this);
            finish();
        }));
        setContentView(root);
    }

    @Override
    public void onBackPressed() {
        AlarmScheduler.stop(this);
        super.onBackPressed();
    }

    private int dp(int v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(Color.WHITE);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private Button button(String s, int bgColor, int fg, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextColor(fg);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        GradientDrawable d = new GradientDrawable();
        d.setColor(bgColor);
        d.setCornerRadius(dp(18));
        if (bgColor == 0) d.setStroke(dp(1), 0x66FFFFFF);
        b.setBackground(d);
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(58));
        lp.topMargin = dp(12);
        b.setLayoutParams(lp);
        return b;
    }
}
