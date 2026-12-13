package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.text.Editable;
import android.text.InputFilter;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.function.Consumer;

final class MobileUi {
    static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);
    private static final Typeface TITLE = Build.VERSION.SDK_INT >= 28
            ? Typeface.create(Typeface.DEFAULT, 625, false) : MEDIUM;
    private static final int CONTROL_HEIGHT = 48;
    final Context context;
    final MobilePalette colors;

    MobileUi(Context context, MobilePalette colors) {
        this.context = context;
        this.colors = colors;
    }

    int dp(int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    View roleMark(int size) {
        return roleMark(size, colors);
    }

    View roleMark(int size, MobilePalette palette) {
        View view = new View(context);
        view.setBackground(new RoleThemeDecoration(palette));
        view.setMinimumWidth(dp(size));
        view.setMinimumHeight(dp(size));
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return view;
    }

    LinearLayout column() {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    LinearLayout row() {
        LinearLayout layout = new LinearLayout(context);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    LinearLayout weightedColumn(LinearLayout parent, int weight, int marginStart) {
        LinearLayout details = column();
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, weight);
        params.setMarginStart(dp(marginStart));
        parent.addView(details, params);
        return details;
    }

    LinearLayout card(int padding) {
        LinearLayout layout = column();
        layout.setPadding(dp(padding), dp(padding), dp(padding), dp(padding));
        layout.setBackground(shape(colors.surface, colors.border, 16));
        return layout;
    }

    FrameLayout divider(int insetStart) {
        FrameLayout wrapper = new FrameLayout(context);
        View line = new View(context);
        line.setBackgroundColor(colors.border);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(MATCH, dp(1));
        params.setMarginStart(dp(insetStart));
        wrapper.addView(line, params);
        return wrapper;
    }

    void add(LinearLayout parent, View child, int topMargin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(MATCH, WRAP);
        params.topMargin = dp(topMargin);
        parent.addView(child, params);
    }

    TextView text(String value, int size, int color) {
        TextView text = new TextView(context);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        return text;
    }

    TextView heading(String value, int size) {
        TextView view = text(value, size, colors.ink);
        view.setTypeface(TITLE);
        if (Build.VERSION.SDK_INT >= 28) view.setAccessibilityHeading(true);
        return view;
    }

    TextView label(String value, View field) {
        TextView view = text(value, 14, colors.ink);
        view.setTypeface(MEDIUM);
        view.setLabelFor(field.getId());
        return view;
    }

    TextView liveText() {
        TextView view = text("", 14, colors.muted);
        view.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        return view;
    }

    void setStatus(TextView view, String value) {
        boolean emptyState = value.contains("没有") || value.contains("暂无");
        if (emptyState && view.getCompoundDrawablesRelative()[0] == null) {
            RoleThemeDecoration mark = new RoleThemeDecoration(colors);
            mark.setBounds(0, 0, dp(16), dp(16));
            view.setCompoundDrawablePadding(dp(6));
            view.setCompoundDrawablesRelative(mark, null, null, null);
        } else if (!emptyState && view.getCompoundDrawablesRelative()[0] instanceof RoleThemeDecoration) {
            view.setCompoundDrawablesRelative(null, null, null, null);
        }
        view.setVisibility(value.isEmpty() ? View.GONE : View.VISIBLE);
        if (!value.contentEquals(view.getText())) view.setText(value);
    }

    EditText entry(String hint, int inputType, int maxLength) {
        EditText field = new EditText(context);
        field.setId(View.generateViewId());
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setInputType(inputType);
        field.setSingleLine(true);
        field.setFilters(new InputFilter[] { new InputFilter.LengthFilter(maxLength) });
        field.setHint(hint);
        field.setTextSize(16);
        field.setTextColor(colors.ink);
        field.setHintTextColor(colors.muted);
        field.setPadding(dp(12), dp(7), dp(12), dp(7));
        field.setMinimumHeight(dp(CONTROL_HEIGHT));
        StateListDrawable outlines = new StateListDrawable();
        outlines.addState(new int[] { android.R.attr.state_focused }, shape(colors.surface, colors.primary, 14));
        outlines.addState(new int[0], shape(colors.input, colors.inputBorder, 14));
        field.setBackground(outlines);
        return field;
    }

    Button button(String label, boolean primary, View.OnClickListener listener) {
        Button button = new Button(context);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setLetterSpacing(0);
        button.setMinWidth(dp(CONTROL_HEIGHT));
        button.setMinimumWidth(dp(CONTROL_HEIGHT));
        button.setMinHeight(dp(CONTROL_HEIGHT));
        button.setMinimumHeight(dp(CONTROL_HEIGHT));
        button.setPadding(dp(14), dp(7), dp(14), dp(7));
        button.setStateListAnimator(null);
        int foreground = primary ? colors.onPrimary : colors.ink;
        button.setTextColor(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { colors.muted, foreground }));
        button.setBackground(actionBackground(primary ? colors.primary : colors.popover,
                primary ? Color.TRANSPARENT : colors.border, foreground, 14));
        button.setOnClickListener(listener);
        return button;
    }

    ImageButton iconButton(IconView.Icon icon, String label, View.OnClickListener listener) {
        ImageButton button = new ImageButton(context);
        button.setContentDescription(label);
        button.setMinimumWidth(dp(CONTROL_HEIGHT));
        button.setMinimumHeight(dp(CONTROL_HEIGHT));
        button.setPadding(dp(13), dp(13), dp(13), dp(13));
        button.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        button.setImageDrawable(icon.drawable(context, dp(20)));
        button.setImageTintList(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { colors.muted, colors.ink }));
        button.setBackground(actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, colors.primary, 14));
        button.setOnClickListener(listener);
        return button;
    }

    void leadingIcon(TextView text, IconView.Icon icon, int size, int spacing) {
        text.setCompoundDrawablesRelative(icon.drawable(context, dp(size)), null, null, null);
        text.setCompoundDrawablePadding(dp(spacing));
        text.setCompoundDrawableTintList(text.getTextColors());
    }

    RippleDrawable actionBackground(int fill, int stroke, int foreground, int radius) {
        return action(fill, stroke, foreground, radius, false);
    }

    RippleDrawable toggleBackground(int fill, int stroke, int foreground, int radius) {
        return action(fill, stroke, foreground, radius, true);
    }

    private RippleDrawable action(int fill, int stroke, int foreground, int radius, boolean toggle) {
        StateListDrawable states = new StateListDrawable();
        if (toggle) {
            states.addState(new int[] { android.R.attr.state_selected, android.R.attr.state_focused },
                    shape(colors.activeSurface, foreground, radius));
            states.addState(new int[] { android.R.attr.state_selected },
                    shape(colors.activeSurface, stroke, radius));
        }
        states.addState(new int[] { -android.R.attr.state_enabled },
                shape(toggle ? fill : colors.popover, stroke, radius));
        states.addState(new int[] { android.R.attr.state_focused }, shape(fill, foreground, radius));
        states.addState(new int[0], shape(fill, stroke, radius));
        int ripple = (foreground & 0x00FFFFFF) | 0x24000000;
        return new RippleDrawable(ColorStateList.valueOf(ripple), states, shape(Color.WHITE, Color.TRANSPARENT, radius));
    }

    GradientDrawable shape(int fill, int stroke, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(dp(radius));
        if (stroke != Color.TRANSPARENT) drawable.setStroke(dp(1), stroke);
        return drawable;
    }

    void observeText(EditText field, Consumer<String> update) {
        field.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence text, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence text, int start, int before, int count) {
                update.accept(text.toString());
            }

            @Override
            public void afterTextChanged(Editable text) {
            }
        });
    }

    boolean handleSubmit(int action, KeyEvent event, Button button) {
        boolean enter = event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER;
        if (enter && event.getAction() != KeyEvent.ACTION_DOWN) return true;
        if (enter || action == EditorInfo.IME_ACTION_DONE || action == EditorInfo.IME_ACTION_SEARCH) {
            if (button != null && button.isEnabled()) button.performClick();
            return true;
        }
        return false;
    }
}
