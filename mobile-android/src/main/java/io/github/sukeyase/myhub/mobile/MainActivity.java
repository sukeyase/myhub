package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.function.Consumer;

public final class MainActivity extends Activity {
    private static final MobileModel MODEL = new MobileModel();
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;

    private final Runnable onStateChanged = this::render;

    private Palette colors;
    private ScrollView scroll;
    private LinearLayout column;
    private boolean showingLibrary;

    private EditText address;
    private EditText pairCode;
    private Button pairButton;
    private TextView pairStatus;

    private EditText search;
    private Spinner typeFilter;
    private Button searchButton;
    private TextView connectionStatus;
    private TextView libraryStatus;
    private Button retryButton;
    private LinearLayout results;
    private LinearLayout pager;
    private Button previous;
    private Button next;
    private TextView pageIndicator;
    private LanClient.Page paintedPage;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        colors = new Palette(dark);
        getWindow().setStatusBarColor(colors.background);
        getWindow().setNavigationBarColor(colors.background);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0
                : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }

    @Override
    protected void onStart() {
        super.onStart();
        MODEL.attach(onStateChanged);
    }

    @Override
    protected void onStop() {
        MODEL.detach(onStateChanged);
        super.onStop();
    }

    private void render() {
        boolean library = MODEL.session != null;
        if (scroll == null || library != showingLibrary) {
            showingLibrary = library;
            createScreen();
            if (library) {
                buildLibrary();
            } else {
                buildPairing();
            }
        }
        if (library) {
            renderLibrary();
        } else {
            renderPairing();
        }
    }

    private void createScreen() {
        scroll = new ScrollView(this);
        scroll.setBackgroundColor(colors.background);
        scroll.setFillViewport(true);
        column = column();
        int screenWidth = getResources().getConfiguration().screenWidthDp;
        int horizontalPadding = dp(Math.max(20, (screenWidth - 540) / 2));
        column.setPadding(horizontalPadding, dp(20), horizontalPadding, dp(24));
        column.setFocusableInTouchMode(true);
        scroll.addView(column, new ScrollView.LayoutParams(MATCH, WRAP));
        setContentView(scroll);
        column.requestFocus();
    }

    private void buildPairing() {
        LinearLayout brand = brand();
        add(column, brand, 0);
        add(column, heading("手机连接"), 29);
        TextView instructions = text(
                "在电脑端打开「设置 → 手机连接」，开启服务并查看地址和配对码。手机和电脑需连接同一个局域网。",
                15, colors.muted);
        add(column, instructions, 8);

        LinearLayout form = card();
        add(column, form, 25);

        address = entry("192.168.1.20:5566",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, 96);
        address.setText(MODEL.addressDraft);
        observeText(address, value -> MODEL.addressDraft = value);
        address.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        add(form, label("电脑地址", address), 0);
        add(form, address, 6);

        pairCode = entry("6 位数字", InputType.TYPE_CLASS_NUMBER, 6);
        pairCode.setImeOptions(EditorInfo.IME_ACTION_DONE);
        pairCode.setOnEditorActionListener((view, action, event) ->
                handleSubmit(action, event, pairButton));
        address.setNextFocusForwardId(pairCode.getId());
        add(form, label("配对码", pairCode), 16);
        add(form, pairCode, 6);

        pairButton = button("配对并连接", true, this::submitPair);
        add(form, pairButton, 20);
        pairStatus = liveText();
        add(form, pairStatus, 12);
    }

    private void submitPair(View view) {
        hideKeyboard();
        MODEL.pair(address.getText().toString(), pairCode.getText().toString());
    }

    private void renderPairing() {
        boolean locked = MODEL.pairing || MODEL.disconnecting;
        address.setEnabled(!locked);
        pairCode.setEnabled(!locked);
        pairButton.setEnabled(!locked);
        pairStatus.setTextColor(MODEL.pairMessageIsError ? colors.error : colors.muted);
        setStatus(pairStatus, MODEL.pairMessage);
    }

    private void buildLibrary() {
        LinearLayout header = row();
        header.addView(brand(), new LinearLayout.LayoutParams(0, WRAP, 1));
        header.addView(button("断开连接", false, view -> {
            hideKeyboard();
            MODEL.disconnect();
        }), new LinearLayout.LayoutParams(WRAP, WRAP));
        add(column, header, 0);

        add(column, heading("资源库"), 18);
        connectionStatus = text("", 14, colors.muted);
        add(column, connectionStatus, 5);

        LinearLayout filterCard = card();
        add(column, filterCard, 20);

        search = entry("输入资源名称", InputType.TYPE_CLASS_TEXT, MobileModel.QUERY_LIMIT);
        search.setText(MODEL.queryDraft);
        observeText(search, value -> MODEL.queryDraft = value);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setOnEditorActionListener((view, action, event) ->
                handleSubmit(action, event, searchButton));
        add(filterCard, label("搜索资源", search), 0);
        searchButton = button("搜索", true, view -> submitSearch());
        LinearLayout searchRow = row();
        searchRow.addView(search, new LinearLayout.LayoutParams(0, WRAP, 1));
        LinearLayout.LayoutParams searchButtonParams = new LinearLayout.LayoutParams(WRAP, WRAP);
        searchButtonParams.setMarginStart(dp(8));
        searchRow.addView(searchButton, searchButtonParams);
        add(filterCard, searchRow, 6);

        typeFilter = new Spinner(this, Spinner.MODE_DROPDOWN);
        typeFilter.setId(View.generateViewId());
        typeFilter.setMinimumHeight(dp(48));
        ArrayAdapter<String> filterItems = new ArrayAdapter<String>(
                this, android.R.layout.simple_spinner_item, MobileModel.TYPE_LABELS) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                TextView item = (TextView) super.getView(position, convertView, parent);
                item.setTextSize(15);
                item.setTextColor(colors.ink);
                return item;
            }
        };
        filterItems.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        typeFilter.setAdapter(filterItems);
        typeFilter.setSelection(MODEL.typeIndex, false);
        typeFilter.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (position != MODEL.typeIndex) submitSearch();
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });
        add(filterCard, label("资源类型", typeFilter), 13);
        add(filterCard, typeFilter, 0);

        libraryStatus = liveText();
        add(column, libraryStatus, 17);
        retryButton = button("重试", false, view -> MODEL.retry());
        add(column, retryButton, 8);

        results = column();
        add(column, results, 10);
        pager = row();
        previous = button("上一页", false, view -> changePage(-1));
        pager.addView(previous);
        pageIndicator = text("", 14, colors.muted);
        pageIndicator.setGravity(Gravity.CENTER);
        pager.addView(pageIndicator, new LinearLayout.LayoutParams(0, WRAP, 1));
        next = button("下一页", false, view -> changePage(1));
        pager.addView(next);
        add(column, pager, 12);
        paintedPage = null;
    }

    private void submitSearch() {
        int selected = typeFilter.getSelectedItemPosition();
        if (selected < 0) return;
        hideKeyboard();
        MODEL.search(search.getText().toString(), selected);
    }

    private void changePage(int offset) {
        if (MODEL.page == null) return;
        int nextPage = MODEL.page.number + offset;
        MODEL.goTo(nextPage);
        scroll.smoothScrollTo(0, 0);
    }

    private void renderLibrary() {
        LanClient.Page page = MODEL.page;
        search.setEnabled(!MODEL.loading);
        searchButton.setEnabled(!MODEL.loading);
        typeFilter.setEnabled(!MODEL.loading);
        boolean unavailable = !MODEL.libraryError.isEmpty();
        retryButton.setVisibility(unavailable ? View.VISIBLE : View.GONE);
        libraryStatus.setTextColor(unavailable ? colors.error : colors.muted);

        String connection;
        String status;
        if (MODEL.loading) {
            connection = "正在读取";
            status = "正在读取资源…";
        } else if (unavailable) {
            connection = "暂不可用";
            status = MODEL.libraryError;
        } else {
            connection = "已连接";
            status = page == null || page.total == 0
                    ? "没有匹配的资源" : "共 " + page.total + " 项资源";
        }
        setStatus(connectionStatus, connection + " · " + MODEL.session.address);
        setStatus(libraryStatus, status);

        if (page != paintedPage) {
            results.removeAllViews();
            if (page != null) {
                for (LanClient.Resource resource : page.items) {
                    add(results, resourceRow(resource), results.getChildCount() == 0 ? 0 : 8);
                }
            }
            paintedPage = page;
        }

        boolean showPager = page != null && page.pageCount > 1;
        pager.setVisibility(showPager ? View.VISIBLE : View.GONE);
        if (showPager) {
            previous.setEnabled(page.number > 1);
            next.setEnabled(page.number < page.pageCount);
            pageIndicator.setText("第 " + page.number + " / " + page.pageCount + " 页");
        }
    }

    private View resourceRow(LanClient.Resource resource) {
        LinearLayout card = card();
        TextView type = text(MobileModel.typeLabel(resource.type), 12, colors.accentText);
        type.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        add(card, type, 0);
        TextView name = text(resource.name.isEmpty() ? "未命名资源" : resource.name, 17, colors.ink);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        add(card, name, 4);
        if (!resource.tags.isEmpty()) {
            add(card, text(String.join(" · ", resource.tags), 13, colors.muted), 6);
        }
        return card;
    }

    private LinearLayout brand() {
        LinearLayout brand = row();
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.myhub_icon);
        icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        brand.addView(icon, new LinearLayout.LayoutParams(dp(37), dp(37)));
        TextView name = text("myhub", 22, colors.ink);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(WRAP, WRAP);
        nameParams.setMarginStart(dp(6));
        brand.addView(name, nameParams);
        return brand;
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private LinearLayout card() {
        LinearLayout layout = column();
        layout.setPadding(dp(16), dp(15), dp(16), dp(15));
        layout.setBackground(shape(colors.surface, colors.border, 16));
        return layout;
    }

    private void add(LinearLayout parent, View child, int topMargin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(MATCH, WRAP);
        params.topMargin = dp(topMargin);
        parent.addView(child, params);
    }

    private TextView text(String value, int size, int color) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        return text;
    }

    private TextView heading(String value) {
        TextView view = text(value, 31, colors.ink);
        view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (Build.VERSION.SDK_INT >= 28) view.setAccessibilityHeading(true);
        return view;
    }

    private TextView label(String value, View field) {
        TextView view = text(value, 14, colors.ink);
        view.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        view.setLabelFor(field.getId());
        return view;
    }

    private TextView liveText() {
        TextView view = text("", 14, colors.muted);
        view.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        return view;
    }

    private void setStatus(TextView view, String message) {
        view.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE);
        if (!message.contentEquals(view.getText())) view.setText(message);
    }

    private EditText entry(String hint, int inputType, int maxLength) {
        EditText field = new EditText(this);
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
        field.setPadding(dp(11), dp(8), dp(11), dp(8));
        field.setMinimumHeight(dp(49));
        GradientDrawable resting = shape(colors.background, colors.border, 11);
        GradientDrawable focused = shape(colors.background, colors.accentText, 11);
        android.graphics.drawable.StateListDrawable outlines = new android.graphics.drawable.StateListDrawable();
        outlines.addState(new int[] { android.R.attr.state_focused }, focused);
        outlines.addState(new int[0], resting);
        field.setBackground(outlines);
        return field;
    }

    private Button button(String label, boolean primary, View.OnClickListener listener) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setLetterSpacing(0);
        button.setMinWidth(0);
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setPadding(dp(14), dp(7), dp(14), dp(7));
        button.setStateListAnimator(null);
        int background = primary ? colors.primary : colors.secondary;
        int foreground = primary ? colors.onPrimary : colors.ink;
        ColorStateList visibleText = new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { colors.muted, foreground });
        button.setTextColor(visibleText);
        GradientDrawable face = shape(background, Color.TRANSPARENT, 12);
        android.graphics.drawable.StateListDrawable states = new android.graphics.drawable.StateListDrawable();
        states.addState(new int[] { -android.R.attr.state_enabled },
                shape(colors.secondary, colors.border, 12));
        states.addState(new int[0], face);
        int highlight = primary ? colors.onPrimary : colors.ink;
        int ripple = (highlight & 0x00FFFFFF) | 0x28000000;
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple), states, null));
        button.setOnClickListener(listener);
        return button;
    }

    private GradientDrawable shape(int fill, int stroke, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(dp(radius));
        if (stroke != Color.TRANSPARENT) drawable.setStroke(dp(1), stroke);
        return drawable;
    }

    private void observeText(EditText field, Consumer<String> update) {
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

    private boolean handleSubmit(int action, KeyEvent event, Button button) {
        boolean enter = event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER;
        if (enter && event.getAction() != KeyEvent.ACTION_DOWN) return true;
        if (enter || action == EditorInfo.IME_ACTION_DONE || action == EditorInfo.IME_ACTION_SEARCH) {
            if (button.isEnabled()) button.performClick();
            return true;
        }
        return false;
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused != null) {
            InputMethodManager keyboard = getSystemService(InputMethodManager.class);
            keyboard.hideSoftInputFromWindow(focused.getWindowToken(), 0);
            column.requestFocus();
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static final class Palette {
        final int background;
        final int surface;
        final int ink;
        final int muted;
        final int border;
        final int primary;
        final int onPrimary;
        final int accentText;
        final int secondary;
        final int error;

        Palette(boolean dark) {
            background = dark ? 0xFF19231D : 0xFFF5F6EF;
            surface = dark ? 0xFF233029 : 0xFFFFFEFA;
            ink = dark ? 0xFFEDF3E9 : 0xFF1C2820;
            muted = dark ? 0xFFB4C3B5 : 0xFF516158;
            border = dark ? 0xFF46554B : 0xFFD7DFD3;
            primary = dark ? 0xFFADD8AE : 0xFF29593E;
            onPrimary = dark ? 0xFF15291D : 0xFFFFFFFF;
            accentText = dark ? 0xFFB9DDB8 : 0xFF2F6647;
            secondary = dark ? 0xFF35463B : 0xFFE5EDE2;
            error = dark ? 0xFFFFB5AD : 0xFF9C2C25;
        }
    }
}
