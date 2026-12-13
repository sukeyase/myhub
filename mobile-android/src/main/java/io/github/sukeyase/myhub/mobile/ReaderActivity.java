package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Map;
import java.util.WeakHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

abstract class ReaderActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    final ThreadPoolExecutor io = new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS,
            new LinkedBlockingQueue<>());
    ReaderSession.Launch launch;
    boolean active;
    private final Map<TextView, Integer> textSizes = new WeakHashMap<>();
    MobileUi controls;

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        for (Map.Entry<TextView, Integer> entry : textSizes.entrySet()) {
            TextView view = entry.getKey();
            if (view != null) view.setTextSize(entry.getValue());
        }
    }

    void resizeText(TextView view, int size) {
        textSizes.put(view, size);
        view.setTextSize(size);
    }

    private final Runnable checkSession = new Runnable() {
        @Override public void run() {
            if (valid()) main.postDelayed(this, 300);
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        launch = ReaderSession.consume(getIntent());
        if (!valid()) return;
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
    }

    @Override protected void onStart() {
        super.onStart();
        active = valid();
        if (active) checkSession.run();
    }

    @Override protected void onStop() {
        active = false;
        main.removeCallbacks(checkSession);
        super.onStop();
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }

    boolean valid() {
        if (launch != null && !isFinishing() && !isDestroyed() && launch.source.isCurrent()) return true;
        finish();
        return false;
    }

    int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    LinearLayout row() {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(android.view.Gravity.CENTER_VERTICAL);
        return row;
    }

    LinearLayout column() {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        return column;
    }

    Button button(String label, View.OnClickListener action) {
        Button button = controls.button(label, false, action);
        resizeText(button, 14);
        return button;
    }

    ImageButton icon(IconView.Icon icon, String label, View.OnClickListener action) {
        return controls.iconButton(icon, label, action);
    }

    void styleControl(View view, int background, int foreground, boolean outlined) {
        int muted = MobilePalette.mix(background, foreground, 36);
        ColorStateList colors = new ColorStateList(
                new int[][] {new int[] {-android.R.attr.state_enabled}, new int[0]},
                new int[] {muted, foreground});
        if (view instanceof TextView) ((TextView) view).setTextColor(colors);
        else if (view instanceof ImageButton) ((ImageButton) view).setImageTintList(colors);
        int fill = outlined ? background : Color.TRANSPARENT;
        int stroke = outlined ? muted : Color.TRANSPARENT;
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[] {-android.R.attr.state_enabled},
                controls.shape(Color.TRANSPARENT, Color.TRANSPARENT, 14));
        states.addState(new int[] {android.R.attr.state_selected, android.R.attr.state_focused},
                controls.shape(MobilePalette.mix(background, foreground, 14), foreground, 14));
        states.addState(new int[] {android.R.attr.state_selected},
                controls.shape(MobilePalette.mix(background, foreground, 9), foreground, 14));
        states.addState(new int[] {android.R.attr.state_focused}, controls.shape(fill, foreground, 14));
        states.addState(new int[0], controls.shape(fill, stroke, 14));
        int ripple = (foreground & 0x00ffffff) | 0x24000000;
        view.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple), states,
                controls.shape(Color.WHITE, Color.TRANSPARENT, 14)));
    }

    Button retry(View.OnClickListener action) {
        Button retry = button("重试", action);
        retry.setMinimumHeight(dp(48));
        retry.setVisibility(View.GONE);
        return retry;
    }

    TextView label(int size) {
        TextView label = controls.text("", size, Color.WHITE);
        textSizes.put(label, size);
        return label;
    }
}
