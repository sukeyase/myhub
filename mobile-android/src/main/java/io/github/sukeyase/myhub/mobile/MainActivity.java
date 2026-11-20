package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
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
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

public final class MainActivity extends Activity {
    private static final MobileModel MODEL = new MobileModel();
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
    private static final int PREVIEW_SIZE = 56;
    private static final int RESOURCE_INSET = 13;
    private static final int RESOURCE_GAP = 10;
    private static final int WIDE_LAYOUT_MIN_DP = 640;
    private static final int WIDE_CONTENT_MAX_DP = 920;
    private static final int GRID_GAP = 10;
    private static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);

    private enum Tab {
        LIBRARY("资源库", Icon.LIBRARY),
        SEARCH("搜索", Icon.SEARCH),
        CONNECTION("连接", Icon.LINK);

        final String title;
        final Icon icon;

        Tab(String title, Icon icon) {
            this.title = title;
            this.icon = icon;
        }
    }

    private final Runnable onStateChanged = this::render;
    private final Runnable onCoversChanged = this::invalidatePreviews;
    private final ScrollPosition[] scrollPositions = new ScrollPosition[Tab.values().length];
    private final TabButton[] tabs = new TabButton[Tab.values().length];

    private Palette colors;
    private boolean wideLayout;
    private boolean started;
    private boolean scrollRestorePending;
    private int lastRecordedScrollY;
    private Tab activeTab;
    private LanClient.Session renderedSession;
    private FrameLayout viewport;
    private ScrollView scroll;
    private LinearLayout content;
    private LinearLayout connectionBadge;
    private View connectionDot;
    private TextView connectionLabel;

    private EditText address;
    private EditText pairCode;
    private String pairCodeDraft = "";
    private Button pairButton;
    private TextView pairStatus;

    private EditText search;
    private Spinner typeFilter;
    private Button searchButton;
    private Button refreshButton;
    private ResultsView listingView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Configuration configuration = getResources().getConfiguration();
        wideLayout = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
                && configuration.screenWidthDp >= WIDE_LAYOUT_MIN_DP;
        boolean dark = (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        colors = new Palette(dark);
        getWindow().setStatusBarColor(colors.background);
        getWindow().setNavigationBarColor(colors.surface);
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0
                : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);

        renderedSession = MODEL.session;
        activeTab = renderedSession == null ? Tab.CONNECTION : Tab.LIBRARY;
        Object retainedDraft = getLastNonConfigurationInstance();
        if (renderedSession == null && retainedDraft instanceof String) {
            pairCodeDraft = (String) retainedDraft;
        }
        if (savedInstanceState != null
                && savedInstanceState.getBoolean("connected") == (renderedSession != null)) {
            activeTab = Tab.values()[savedInstanceState.getInt("tab", activeTab.ordinal())];
            for (Tab tab : Tab.values()) {
                scrollPositions[tab.ordinal()] = ScrollPosition.read(savedInstanceState, tab);
            }
        }
        buildShell();
    }

    @Override
    public Object onRetainNonConfigurationInstance() {
        return pairCodeDraft;
    }

    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        MODEL.covers.attach(onCoversChanged);
        MODEL.attach(onStateChanged);
        invalidatePreviews();
    }

    @Override
    protected void onStop() {
        started = false;
        MODEL.covers.detach(onCoversChanged);
        MODEL.detach(onStateChanged);
        super.onStop();
    }

    private void invalidatePreviews() {
        if (scroll != null) scroll.invalidate();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        rememberScroll();
        state.putInt("tab", activeTab.ordinal());
        state.putBoolean("connected", renderedSession != null);
        for (Tab tab : Tab.values()) {
            ScrollPosition position = scrollPositions[tab.ordinal()];
            if (position != null) position.save(state, tab);
        }
    }

    @Override
    public void onBackPressed() {
        Tab home = MODEL.session == null ? Tab.CONNECTION : Tab.LIBRARY;
        if (activeTab == home) super.onBackPressed();
        else selectTab(home);
    }

    private void buildShell() {
        LinearLayout shell = column();
        shell.setBackgroundColor(colors.background);

        LinearLayout header = row();
        header.setPadding(dp(gutter()), dp(7), dp(gutter()), dp(9));
        header.setMinimumHeight(dp(57));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.myhub_icon);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        header.addView(logo, new LinearLayout.LayoutParams(dp(34), dp(34)));
        TextView brand = text("myhub", 23, colors.ink);
        brand.setTypeface(MEDIUM);
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(0, WRAP, 1);
        brandParams.setMarginStart(dp(8));
        header.addView(brand, brandParams);

        connectionBadge = row();
        connectionBadge.setPadding(dp(10), dp(5), dp(10), dp(5));
        connectionDot = new View(this);
        connectionDot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        connectionBadge.addView(connectionDot, new LinearLayout.LayoutParams(dp(7), dp(7)));
        connectionLabel = text("", 12, colors.muted);
        connectionLabel.setTypeface(MEDIUM);
        LinearLayout.LayoutParams badgeLabel = new LinearLayout.LayoutParams(WRAP, WRAP);
        badgeLabel.setMarginStart(dp(6));
        connectionBadge.addView(connectionLabel, badgeLabel);
        header.addView(connectionBadge, new LinearLayout.LayoutParams(WRAP, WRAP));
        add(shell, header, 0);
        add(shell, divider(0), 0);

        viewport = new FrameLayout(this);
        shell.addView(viewport, new LinearLayout.LayoutParams(MATCH, 0, 1));

        add(shell, divider(0), 0);
        LinearLayout nav = row();
        nav.setBackgroundColor(colors.surface);
        int navPadding = dp(Math.max(8, gutter(540) - 6));
        nav.setPadding(navPadding, dp(5), navPadding, dp(5));
        for (Tab tab : Tab.values()) {
            TabButton item = new TabButton(tab);
            tabs[tab.ordinal()] = item;
            nav.addView(item, new LinearLayout.LayoutParams(0, WRAP, 1));
        }
        add(shell, nav, 0);
        setContentView(shell);
        viewport.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (started) {
                restoreScroll();
                if (listingView != null) listingView.renderPreviews();
            }
            return true;
        });
    }

    private void render() {
        if (renderedSession != MODEL.session) {
            hideKeyboard();
            renderedSession = MODEL.session;
            activeTab = renderedSession == null ? Tab.CONNECTION : Tab.LIBRARY;
            pairCodeDraft = "";
            Arrays.fill(scrollPositions, null);
            showScreen();
        } else if (scroll == null) {
            showScreen();
        }

        boolean connected = MODEL.session != null;
        boolean unavailable = connected && MODEL.connectionUnavailable;
        int color = unavailable ? colors.error : connected ? colors.accent : colors.muted;
        connectionBadge.setBackground(shape(unavailable ? colors.errorSurface
                : connected ? colors.accentSurface : colors.neutralSurface, Color.TRANSPARENT, 20));
        connectionDot.setBackground(shape(color, Color.TRANSPARENT, 7));
        connectionLabel.setTextColor(color);
        setStatus(connectionLabel, unavailable ? "暂不可用" : connected ? "已连接" : "未连接");

        if (activeTab == Tab.CONNECTION) {
            if (!connected) renderPairing();
            else setStatus(pairStatus, unavailable ? "电脑暂不可用，可回到资源库重试。" : "");
        }
        if (activeTab == Tab.SEARCH && connected) {
            search.setEnabled(!MODEL.search.loading);
            searchButton.setEnabled(!MODEL.search.loading);
            typeFilter.setEnabled(!MODEL.search.loading);
        }
        if (activeTab == Tab.LIBRARY && connected) refreshButton.setEnabled(!MODEL.library.loading);
        if (listingView != null) listingView.render();
    }

    private void selectTab(Tab tab) {
        if (tab == activeTab) return;
        rememberScroll();
        hideKeyboard();
        activeTab = tab;
        showScreen();
        render();
    }

    private void rememberScroll() {
        if (scroll == null || scrollRestorePending) return;
        int y = scroll.getScrollY();
        // A taller viewport can clamp the requested position. Keep the anchor until we move.
        if (y == lastRecordedScrollY) return;
        scrollPositions[activeTab.ordinal()] = listingView == null
                ? new ScrollPosition(y) : listingView.captureScroll(y);
        lastRecordedScrollY = y;
    }

    private void restoreScroll() {
        if (!scrollRestorePending || scroll == null || !scroll.isLaidOut()) return;
        ScrollPosition position = scrollPositions[activeTab.ordinal()];
        int y = position == null ? 0 : listingView == null
                ? position.y : listingView.resolveScroll(position);
        scroll.scrollTo(0, y);
        lastRecordedScrollY = scroll.getScrollY();
        scrollRestorePending = false;
    }

    private void resetScroll() {
        scrollPositions[activeTab.ordinal()] = null;
        scrollRestorePending = false;
        lastRecordedScrollY = 0;
        scroll.scrollTo(0, 0);
    }

    private static final class ScrollPosition {
        final int y;
        final int pageNumber;
        final int resourceIndex;
        final int rowOffset;

        ScrollPosition(int y) {
            this(y, 0, -1, 0);
        }

        ScrollPosition(int y, int pageNumber, int resourceIndex, int rowOffset) {
            this.y = y;
            this.pageNumber = pageNumber;
            this.resourceIndex = resourceIndex;
            this.rowOffset = rowOffset;
        }

        static ScrollPosition read(Bundle state, Tab tab) {
            int[] values = state.getIntArray("position_" + tab.name());
            if (values == null || values.length != 4) return null;
            return new ScrollPosition(values[0], values[1], values[2], values[3]);
        }

        void save(Bundle state, Tab tab) {
            state.putIntArray("position_" + tab.name(), new int[] { y, pageNumber, resourceIndex, rowOffset });
        }
    }

    private void showScreen() {
        MODEL.covers.clearVisible();
        for (Tab tab : Tab.values()) tabs[tab.ordinal()].setActive(tab == activeTab);
        address = null;
        pairCode = null;
        pairButton = null;
        pairStatus = null;
        search = null;
        typeFilter = null;
        searchButton = null;
        refreshButton = null;
        listingView = null;
        ScrollView newScroll = new ScrollView(this);
        newScroll.setFillViewport(true);
        if (Build.VERSION.SDK_INT >= 28) newScroll.setAccessibilityPaneTitle(activeTab.title);
        scroll = newScroll;
        scrollRestorePending = true;

        content = column();
        int horizontal = dp(gutter());
        content.setPadding(horizontal, dp(wideLayout ? 12 : 17), horizontal, dp(wideLayout ? 16 : 22));
        content.setFocusableInTouchMode(true);
        scroll.addView(content, new ScrollView.LayoutParams(MATCH, WRAP));
        viewport.removeAllViews();
        viewport.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));

        if (activeTab == Tab.CONNECTION) {
            if (MODEL.session == null) buildPairing();
            else buildConnected();
        } else if (MODEL.session == null) {
            add(content, heading(activeTab.title, colors.ink), 0);
            add(content, emptyCard(activeTab.icon), 14);
        } else if (activeTab == Tab.LIBRARY) {
            buildLibrary();
        } else {
            buildSearch();
        }

        if (getCurrentFocus() == null) content.requestFocus();
    }

    private LinearLayout buildConnectionPanels(String subtitle, String instructions) {
        LinearLayout panel = hero();
        LinearLayout introduction = row();
        LinearLayout details = weightedColumn(introduction);
        add(details, heading("手机连接", colors.heroText), 0);
        add(details, text(subtitle, 14, colors.heroMuted), 3);
        IconView glyph = new IconView(this, Icon.DEVICE, colors.heroText, 25);
        glyph.setBackground(shape(colors.heroOverlay, Color.TRANSPARENT, 15));
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(dp(49), dp(49));
        iconParams.setMarginStart(dp(12));
        introduction.addView(glyph, iconParams);
        add(panel, introduction, 0);
        LinearLayout form = card(16);
        if (wideLayout) {
            if (!instructions.isEmpty()) add(panel, text(instructions, 14, colors.heroMuted), 14);
            LinearLayout panels = row();
            panels.setGravity(Gravity.TOP);
            panels.addView(panel, new LinearLayout.LayoutParams(0, MATCH, 4));
            LinearLayout.LayoutParams formParams = new LinearLayout.LayoutParams(0, MATCH, 6);
            formParams.setMarginStart(dp(14));
            panels.addView(form, formParams);
            add(content, panels, 0);
        } else {
            add(content, panel, 0);
            if (!instructions.isEmpty()) add(content, text(instructions, 14, colors.muted), 13);
            add(content, form, 14);
        }
        return form;
    }

    private void buildPairing() {
        LinearLayout form = buildConnectionPanels("在同一局域网配对",
                "打开电脑端的「设置 → 手机连接」，开启服务后填入地址和配对码。");
        address = entry("192.168.1.20:5566",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, 96);
        address.setText(MODEL.addressDraft);
        observeText(address, value -> MODEL.addressDraft = value);
        address.setImeOptions(EditorInfo.IME_ACTION_NEXT);

        pairCode = entry("6 位数字", InputType.TYPE_CLASS_NUMBER, 6);
        pairCode.setText(pairCodeDraft);
        observeText(pairCode, value -> pairCodeDraft = value);
        pairCode.setImeOptions(EditorInfo.IME_ACTION_DONE);
        pairCode.setOnEditorActionListener((view, action, event) ->
                view == pairCode && handleSubmit(action, event, pairButton));
        address.setNextFocusForwardId(pairCode.getId());

        LinearLayout addressField = form;
        LinearLayout codeField = form;
        if (wideLayout) {
            LinearLayout fields = row();
            fields.setGravity(Gravity.TOP);
            addressField = weightedColumn(fields, 3, 0);
            codeField = weightedColumn(fields, 2, 12);
            add(form, fields, 0);
        }
        add(addressField, label("电脑地址", address), 0);
        add(addressField, address, 5);
        add(codeField, label("配对码", pairCode), wideLayout ? 0 : 12);
        add(codeField, pairCode, 5);

        pairButton = button("配对并连接", true, view -> {
            hideKeyboard();
            MODEL.pair(address.getText().toString(), pairCode.getText().toString());
        });
        add(form, pairButton, 14);
        pairStatus = liveText();
        add(form, pairStatus, 9);
    }

    private void renderPairing() {
        boolean locked = MODEL.pairing || MODEL.disconnecting;
        address.setEnabled(!locked);
        pairCode.setEnabled(!locked);
        pairButton.setEnabled(!locked);
        pairStatus.setTextColor(MODEL.pairMessageIsError ? colors.error : colors.muted);
        setStatus(pairStatus, MODEL.pairMessage);
    }

    private void buildConnected() {
        LinearLayout panel = buildConnectionPanels("当前电脑", "");
        add(panel, text("电脑地址", 13, colors.muted), 0);
        TextView connectedAddress = text(MODEL.session.address, 17, colors.ink);
        connectedAddress.setTypeface(MEDIUM);
        add(panel, connectedAddress, 4);
        pairStatus = liveText();
        pairStatus.setTextColor(colors.error);
        add(panel, pairStatus, 8);
        add(panel, button("断开连接", false, view -> MODEL.disconnect()), 12);
    }

    private void buildLibrary() {
        LinearLayout hero = hero();
        LinearLayout top = row();
        LinearLayout details = weightedColumn(top);
        add(details, heading("资源库", colors.heroText), 0);
        TextView summary = liveText();
        summary.setTextColor(colors.heroMuted);
        add(details, summary, 3);
        refreshButton = button("刷新", false, view -> {
            resetScroll();
            MODEL.reload(MODEL.library);
        });
        refreshButton.setContentDescription("刷新资源");
        refreshButton.setTextColor(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { colors.heroMuted, colors.heroText }));
        refreshButton.setBackground(actionBackground(colors.heroOverlay, colors.heroMuted, 15));
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(WRAP, WRAP);
        actionParams.setMarginStart(dp(12));
        top.addView(refreshButton, actionParams);
        add(hero, top, 0);
        add(content, hero, 0);
        listingView = new ResultsView(MODEL.library, summary);
    }

    private void buildSearch() {
        add(content, heading("搜索", colors.ink), 0);
        LinearLayout filterCard = card(wideLayout ? 12 : 14);
        add(content, filterCard, wideLayout ? 9 : 13);

        search = entry("输入资源名称", InputType.TYPE_CLASS_TEXT, MobileModel.QUERY_LIMIT);
        search.setText(MODEL.queryDraft);
        observeText(search, value -> MODEL.queryDraft = value);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setOnEditorActionListener((view, action, event) ->
                view == search && handleSubmit(action, event, searchButton));
        searchButton = button("搜索", true, view -> submitSearch());
        LinearLayout.LayoutParams searchAction = new LinearLayout.LayoutParams(WRAP, WRAP);
        searchAction.setMarginStart(dp(8));

        typeFilter = new Spinner(this, Spinner.MODE_DROPDOWN);
        typeFilter.setId(View.generateViewId());
        typeFilter.setMinimumHeight(dp(48));
        typeFilter.setPadding(dp(3), 0, dp(10), 0);
        typeFilter.setBackgroundTintList(ColorStateList.valueOf(colors.accent));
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
        typeFilter.setSelection(MODEL.search.typeIndex, false);
        typeFilter.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (parent == typeFilter && position != MODEL.search.typeIndex) submitSearch();
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        LinearLayout searchRow = row();
        if (wideLayout) {
            searchRow.setGravity(Gravity.BOTTOM);
            LinearLayout nameField = weightedColumn(searchRow, 3, 0);
            add(nameField, label("资源名称", search), 0);
            add(nameField, search, 5);
            LinearLayout typeField = weightedColumn(searchRow, 2, 12);
            add(typeField, label("资源类型", typeFilter), 0);
            add(typeField, typeFilter, 5);
            searchRow.addView(searchButton, searchAction);
            add(filterCard, searchRow, 0);
        } else {
            add(filterCard, label("资源名称", search), 0);
            searchRow.addView(search, new LinearLayout.LayoutParams(0, WRAP, 1));
            searchRow.addView(searchButton, searchAction);
            add(filterCard, searchRow, 5);
            add(filterCard, label("资源类型", typeFilter), 10);
            add(filterCard, typeFilter, 2);
        }
        listingView = new ResultsView(MODEL.search, null);
    }

    private void submitSearch() {
        int selected = typeFilter.getSelectedItemPosition();
        if (selected < 0 || MODEL.search.loading) return;
        hideKeyboard();
        resetScroll();
        MODEL.search(search.getText().toString(), selected);
    }

    private final class ResultsView {
        private final MobileModel.Listing listing;
        private final TextView summary;
        private final LinearLayout feedback;
        private final TextView feedbackText;
        private final Button retry;
        private final LinearLayout group;
        private final LinearLayout pager;
        private final Button previous;
        private final Button next;
        private final TextView pageIndicator;
        private final int columns = wideLayout ? 2 : 1;
        private final List<View> resourceRows = new ArrayList<>();
        private final List<ResourcePreview> previews = new ArrayList<>();
        private final Rect visibleBounds = new Rect();
        private LanClient.Page paintedPage;

        ResultsView(MobileModel.Listing listing, TextView heroSummary) {
            this.listing = listing;
            summary = heroSummary == null ? liveText() : heroSummary;
            if (heroSummary == null) add(content, summary, wideLayout ? 9 : 13);

            feedback = card(14);
            feedbackText = liveText();
            add(feedback, feedbackText, 0);
            retry = button("重试", false, view -> MODEL.reload(listing));
            add(feedback, retry, 9);
            add(content, feedback, 12);

            group = column();
            if (!wideLayout) group.setBackground(shape(colors.surface, colors.border, 17));
            add(content, group, heroSummary == null ? 8 : 13);

            pager = row();
            previous = button("上一页", false, view -> changePage(-1));
            pager.addView(previous, new LinearLayout.LayoutParams(WRAP, WRAP));
            pageIndicator = text("", 13, colors.muted);
            pageIndicator.setGravity(Gravity.CENTER);
            pager.addView(pageIndicator, new LinearLayout.LayoutParams(0, WRAP, 1));
            next = button("下一页", false, view -> changePage(1));
            pager.addView(next, new LinearLayout.LayoutParams(WRAP, WRAP));
            add(content, pager, 12);
        }

        private void changePage(int offset) {
            if (listing.page == null) return;
            resetScroll();
            MODEL.goTo(listing, listing.page.number + offset);
        }

        void render() {
            LanClient.Page page = listing.page;
            boolean failed = !listing.error.isEmpty();
            boolean library = listing == MODEL.library;
            String summaryText = "";
            String message = "";
            if (listing.loading) {
                summaryText = "正在读取资源…";
            } else if (failed) {
                if (library) summaryText = "资源读取失败";
                message = listing.error;
            } else if (page == null) {
                message = "输入名称或选择类型，查找电脑上的资源。";
            } else {
                summaryText = "共 " + page.total + " 项资源";
                if (page.total == 0) message = library ? "资源库暂无资源。" : "没有匹配的资源。";
            }
            setStatus(summary, summaryText);
            setStatus(feedbackText, message);
            feedbackText.setTextColor(failed ? colors.error : colors.muted);
            feedback.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE);
            retry.setVisibility(failed ? View.VISIBLE : View.GONE);

            if (paintedPage != page) {
                MODEL.covers.clearVisible();
                previews.clear();
                resourceRows.clear();
                group.removeAllViews();
                if (page != null) addResources(page.items);
                paintedPage = page;
            }
            group.setVisibility(group.getChildCount() == 0 ? View.GONE : View.VISIBLE);
            boolean showPager = page != null && page.pageCount > 1;
            pager.setVisibility(showPager ? View.VISIBLE : View.GONE);
            if (showPager) {
                previous.setEnabled(page.number > 1);
                next.setEnabled(page.number < page.pageCount);
                pageIndicator.setText("第 " + page.number + " / " + page.pageCount + " 页");
            }
        }

        private void addResources(List<LanClient.Resource> items) {
            for (int index = 0; index < items.size(); index += columns) {
                View first = resourceRow(items.get(index), previews);
                if (columns == 1) {
                    if (index > 0) add(group, divider(RESOURCE_INSET + PREVIEW_SIZE + RESOURCE_GAP), 0);
                    add(group, first, 0);
                    resourceRows.add(first);
                    continue;
                }

                LinearLayout pair = row();
                pair.addView(first, new LinearLayout.LayoutParams(0, MATCH, 1));
                View second = index + 1 < items.size()
                        ? resourceRow(items.get(index + 1), previews) : new View(MainActivity.this);
                LinearLayout.LayoutParams secondParams = new LinearLayout.LayoutParams(0, MATCH, 1);
                secondParams.setMarginStart(dp(GRID_GAP));
                pair.addView(second, secondParams);
                add(group, pair, index == 0 ? 0 : GRID_GAP);
                resourceRows.add(pair);
            }
        }

        ScrollPosition captureScroll(int y) {
            int localY = y - group.getTop();
            if (paintedPage != null && localY >= 0) {
                for (int index = 0; index < resourceRows.size(); index++) {
                    View row = resourceRows.get(index);
                    if (row.getBottom() > localY) {
                        return new ScrollPosition(y, paintedPage.number, index * columns, localY - row.getTop());
                    }
                }
            }
            return new ScrollPosition(y);
        }

        int resolveScroll(ScrollPosition position) {
            if (position.resourceIndex < 0) return position.y;
            if (paintedPage == null || paintedPage.number != position.pageNumber
                    || position.resourceIndex >= paintedPage.items.size()) return 0;
            View row = resourceRows.get(position.resourceIndex / columns);
            return group.getTop() + row.getTop() + Math.min(position.rowOffset, row.getHeight() - 1);
        }

        void renderPreviews() {
            if (previews.isEmpty()) return;
            Set<String> pending = new LinkedHashSet<>();
            for (ResourcePreview preview : previews) {
                if (preview.hasImage || !preview.getGlobalVisibleRect(visibleBounds)) continue;
                Bitmap bitmap = MODEL.covers.cached(preview.coverId);
                if (bitmap == null) pending.add(preview.coverId);
                else preview.show(bitmap);
            }
            MODEL.covers.show(pending);
        }
    }

    private LinearLayout resourceRow(LanClient.Resource resource, List<ResourcePreview> previews) {
        LinearLayout row = row();
        row.setPadding(dp(RESOURCE_INSET), dp(8), dp(RESOURCE_INSET), dp(8));
        if (wideLayout) row.setBackground(shape(colors.surface, colors.border, 14));

        Icon icon = Icon.BOX;
        int fill = colors.neutralSurface;
        int mark = colors.muted;
        switch (resource.type) {
            case "games":
                icon = Icon.GAME;
                fill = colors.accentSurface;
                mark = colors.accent;
                break;
            case "software":
                icon = Icon.DEVICE;
                fill = colors.blueSurface;
                mark = colors.blue;
                break;
            case "manga":
            case "novel":
                icon = Icon.BOOK;
                fill = colors.amberSurface;
                mark = colors.amber;
                break;
            case "singleImage":
                icon = Icon.IMAGE;
                fill = colors.amberSurface;
                mark = colors.amber;
                break;
            case "video":
            case "videoFolder":
                icon = Icon.VIDEO;
                fill = colors.violetSurface;
                mark = colors.violet;
                break;
            case "audio":
            case "audioFolder":
                icon = Icon.AUDIO;
                fill = colors.violetSurface;
                mark = colors.violet;
                break;
            case "website":
                icon = Icon.WEB;
                fill = colors.blueSurface;
                mark = colors.blue;
                break;
        }
        ResourcePreview preview = new ResourcePreview(resource.coverId, icon, fill, mark);
        row.addView(preview, new LinearLayout.LayoutParams(dp(PREVIEW_SIZE), dp(PREVIEW_SIZE)));
        if (resource.coverId != null) previews.add(preview);

        LinearLayout details = column();
        LinearLayout.LayoutParams detailsParams = new LinearLayout.LayoutParams(0, WRAP, 1);
        detailsParams.setMarginStart(dp(RESOURCE_GAP));
        row.addView(details, detailsParams);
        TextView name = text(resource.name.isEmpty() ? "未命名资源" : resource.name, 16, colors.ink);
        name.setTypeface(MEDIUM);
        add(details, name, 0);
        String metadata = MobileModel.typeLabel(resource.type);
        if (!resource.tags.isEmpty()) metadata += " · " + String.join(" · ", resource.tags);
        add(details, text(metadata, 13, colors.muted), 2);
        return row;
    }

    private final class ResourcePreview extends FrameLayout {
        final String coverId;
        private final IconView glyph;
        private final ImageView image;
        private boolean hasImage;

        ResourcePreview(String coverId, Icon icon, int fill, int mark) {
            super(MainActivity.this);
            this.coverId = coverId;
            setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            setBackground(shape(fill, Color.TRANSPARENT, 10));
            setClipToOutline(true);

            glyph = new IconView(MainActivity.this, icon, mark, 24);
            addView(glyph, new FrameLayout.LayoutParams(MATCH, MATCH));

            image = new ImageView(MainActivity.this);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setVisibility(View.INVISIBLE);
            addView(image, new FrameLayout.LayoutParams(MATCH, MATCH));
        }

        void show(Bitmap bitmap) {
            image.setImageBitmap(bitmap);
            image.setVisibility(View.VISIBLE);
            glyph.setVisibility(View.INVISIBLE);
            hasImage = true;
        }
    }

    private LinearLayout emptyCard(Icon icon) {
        LinearLayout panel = card(16);
        LinearLayout top = row();
        IconView cue = new IconView(this, icon, colors.accent, 23);
        cue.setBackground(shape(colors.accentSurface, Color.TRANSPARENT, 13));
        top.addView(cue, new LinearLayout.LayoutParams(dp(45), dp(45)));
        LinearLayout details = column();
        LinearLayout.LayoutParams detailsParams = new LinearLayout.LayoutParams(0, WRAP, 1);
        detailsParams.setMarginStart(dp(11));
        top.addView(details, detailsParams);
        TextView headline = text("尚未连接电脑", 16, colors.ink);
        headline.setTypeface(MEDIUM);
        add(details, headline, 0);
        add(details, text("配对后即可访问电脑上的资源。", 14, colors.muted), 3);
        add(panel, top, 0);
        add(panel, button("去连接", true, view -> selectTab(Tab.CONNECTION)), 13);
        return panel;
    }

    private final class TabButton extends LinearLayout {
        private final IconView icon;
        private final TextView label;

        TabButton(Tab tab) {
            super(MainActivity.this);
            setOrientation(VERTICAL);
            setGravity(Gravity.CENTER);
            setPadding(dp(3), dp(4), dp(3), dp(4));
            setMinimumHeight(dp(55));
            setFocusable(true);
            setContentDescription(tab.title);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
            setBackground(actionBackground(Color.TRANSPARENT, colors.accent, 14));

            icon = new IconView(MainActivity.this, tab.icon, colors.muted, 22);
            addView(icon, new LinearLayout.LayoutParams(dp(51), dp(27)));
            label = text(tab.title, 12, colors.muted);
            label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            label.setGravity(Gravity.CENTER);
            addView(label, new LinearLayout.LayoutParams(MATCH, WRAP));
            setOnClickListener(view -> selectTab(tab));
        }

        void setActive(boolean active) {
            setSelected(active);
            icon.setBackground(active ? shape(colors.accentSurface, Color.TRANSPARENT, 14) : null);
            icon.setColor(active ? colors.accent : colors.muted);
            label.setTextColor(active ? colors.accent : colors.muted);
            label.setTypeface(active ? MEDIUM : Typeface.DEFAULT);
        }

        @Override
        public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
            super.onInitializeAccessibilityNodeInfo(info);
            info.setClassName(Button.class.getName());
        }
    }

    private LinearLayout hero() {
        LinearLayout panel = column();
        panel.setPadding(dp(17), dp(15), dp(16), dp(16));
        GradientDrawable fill = new GradientDrawable(GradientDrawable.Orientation.TL_BR,
                new int[] { colors.heroStart, colors.heroEnd });
        fill.setCornerRadius(dp(20));
        panel.setBackground(fill);
        return panel;
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private LinearLayout weightedColumn(LinearLayout parent) {
        return weightedColumn(parent, 1, 0);
    }

    private LinearLayout weightedColumn(LinearLayout parent, int weight, int marginStart) {
        LinearLayout details = column();
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, weight);
        params.setMarginStart(dp(marginStart));
        parent.addView(details, params);
        return details;
    }

    private LinearLayout card(int padding) {
        LinearLayout layout = column();
        layout.setPadding(dp(padding), dp(padding), dp(padding), dp(padding));
        layout.setBackground(shape(colors.surface, colors.border, 17));
        return layout;
    }

    private FrameLayout divider(int insetStart) {
        FrameLayout wrapper = new FrameLayout(this);
        View line = new View(this);
        line.setBackgroundColor(colors.border);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(MATCH, dp(1));
        params.setMarginStart(dp(insetStart));
        wrapper.addView(line, params);
        return wrapper;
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

    private TextView heading(String value, int color) {
        TextView view = text(value, 29, color);
        view.setTypeface(MEDIUM);
        if (Build.VERSION.SDK_INT >= 28) view.setAccessibilityHeading(true);
        return view;
    }

    private TextView label(String value, View field) {
        TextView view = text(value, 14, colors.ink);
        view.setTypeface(MEDIUM);
        view.setLabelFor(field.getId());
        return view;
    }

    private TextView liveText() {
        TextView view = text("", 14, colors.muted);
        view.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        return view;
    }

    private void setStatus(TextView view, String value) {
        view.setVisibility(value.isEmpty() ? View.GONE : View.VISIBLE);
        if (!value.contentEquals(view.getText())) view.setText(value);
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
        field.setPadding(dp(12), dp(7), dp(12), dp(7));
        field.setMinimumHeight(dp(48));
        StateListDrawable outlines = new StateListDrawable();
        outlines.addState(new int[] { android.R.attr.state_focused }, shape(colors.background, colors.accent, 11));
        outlines.addState(new int[0], shape(colors.background, colors.border, 11));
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
        int foreground = primary ? colors.onPrimary : colors.ink;
        button.setTextColor(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { primary ? colors.onPrimary : colors.muted, foreground }));
        button.setBackground(actionBackground(primary ? colors.primary : colors.accentSurface, foreground, 12));
        button.setOnClickListener(listener);
        return button;
    }

    private RippleDrawable actionBackground(int fill, int foreground, int radius) {
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[] { -android.R.attr.state_enabled }, shape(fill, Color.TRANSPARENT, radius));
        states.addState(new int[] { android.R.attr.state_focused }, shape(fill, foreground, radius));
        states.addState(new int[0], shape(fill, Color.TRANSPARENT, radius));
        int ripple = (foreground & 0x00FFFFFF) | 0x24000000;
        return new RippleDrawable(ColorStateList.valueOf(ripple), states, shape(Color.WHITE, Color.TRANSPARENT, radius));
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
            if (button != null && button.isEnabled()) button.performClick();
            return true;
        }
        return false;
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused == null) return;
        InputMethodManager keyboard = getSystemService(InputMethodManager.class);
        keyboard.hideSoftInputFromWindow(focused.getWindowToken(), 0);
        if (focused instanceof EditText && content != null) content.requestFocus();
    }

    private int gutter() {
        return gutter(wideLayout ? WIDE_CONTENT_MAX_DP : 540);
    }

    private int gutter(int contentMaxWidth) {
        return Math.max(18, (getResources().getConfiguration().screenWidthDp - contentMaxWidth) / 2);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static final class Palette {
        final int background, surface, border, ink, muted, primary, onPrimary;
        final int accent, accentSurface, neutralSurface, error, errorSurface;
        final int blue, blueSurface, amber, amberSurface, violet, violetSurface;
        final int heroStart, heroEnd, heroText, heroMuted, heroOverlay;

        Palette(boolean dark) {
            background = dark ? 0xFF15211A : 0xFFF3F6EF;
            surface = dark ? 0xFF202E25 : 0xFFFDFFFA;
            border = dark ? 0xFF384B3C : 0xFFD8E1D3;
            ink = dark ? 0xFFEEF5EB : 0xFF1A2A20;
            muted = dark ? 0xFFB8C9B9 : 0xFF4E6255;
            primary = dark ? 0xFFBFE6BD : 0xFF26543A;
            onPrimary = dark ? 0xFF193626 : 0xFFFFFFFF;
            accent = dark ? 0xFFBCDFBB : 0xFF29543A;
            accentSurface = dark ? 0xFF304C39 : 0xFFDFEEDF;
            neutralSurface = dark ? 0xFF2C3D31 : 0xFFE7EDE4;
            error = dark ? 0xFFFFB6AA : 0xFF943B2F;
            errorSurface = dark ? 0xFF482F29 : 0xFFF9E6E0;
            blue = dark ? 0xFFC1E4EC : 0xFF2C5861;
            blueSurface = dark ? 0xFF2A4649 : 0xFFE3F0F0;
            amber = dark ? 0xFFF1D59D : 0xFF6A501C;
            amberSurface = dark ? 0xFF483D29 : 0xFFF6EBCE;
            violet = dark ? 0xFFE0D3FA : 0xFF614A7D;
            violetSurface = dark ? 0xFF433452 : 0xFFEFE8F6;
            heroStart = dark ? 0xFF254332 : 0xFF1E4936;
            heroEnd = dark ? 0xFF315741 : 0xFF386446;
            heroText = 0xFFF5FAF1;
            heroMuted = 0xFFDAEDDA;
            heroOverlay = 0x22F7FCF2;
        }
    }
}
