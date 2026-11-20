package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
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
import java.util.Collections;
import java.util.List;

import io.github.sukeyase.myhub.mobile.BottomNavigation.Tab;
import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

public final class MainActivity extends Activity {
    private static final MobileModel MODEL = new MobileModel();
    private static final int WIDE_LAYOUT_MIN_DP = 640;
    private static final int WIDE_CONTENT_MAX_DP = 920;
    private static final int FEED_GUTTER_DP = 8;
    private static final int GRID_GAP_DP = 8;

    private final Runnable onStateChanged = this::render;
    private final Runnable onCoversChanged = this::invalidatePreviews;
    private final ScrollPosition[] scrollPositions = new ScrollPosition[Tab.values().length];

    private MobileUi ui;
    private MobilePalette colors;
    private boolean dark;
    private String renderedTheme;
    private boolean wideLayout;
    private boolean shortFeed;
    private boolean started;
    private boolean scrollRestorePending;
    private int lastRecordedScrollY;
    private int detailScrollY;
    private Tab activeTab;
    private LanClient.Session renderedSession;
    private LanClient.Resource renderedDetailResource;
    private ResourceViews.Detail detailView;
    private final Rect detailCoverBounds = new Rect();
    private FrameLayout viewport;
    private ScrollView scroll;
    private LinearLayout content;
    private BottomNavigation navigation;
    private LinearLayout headerCenter;
    private TextView headerSummary;
    private LinearLayout connectionBadge;
    private View connectionDot;
    private TextView connectionLabel;

    private String pairCodeDraft = "";
    private ConnectionView connectionView;

    private EditText search;
    private Spinner typeFilter;
    private Button searchButton;
    private Button refreshButton;
    private CategoryFilterView libraryFilters;
    private ResultsView listingView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Configuration configuration = getResources().getConfiguration();
        wideLayout = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
                && configuration.screenWidthDp >= WIDE_LAYOUT_MIN_DP;
        shortFeed = wideLayout && configuration.screenHeightDp < 460;
        dark = (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        getWindow().getDecorView().setSystemUiVisibility(dark ? 0
                : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (Build.VERSION.SDK_INT >= 29) getWindow().setNavigationBarContrastEnforced(false);

        renderedSession = MODEL.session;
        renderedDetailResource = MODEL.detailResource;
        activeTab = renderedSession == null ? Tab.CONNECTION : Tab.LIBRARY;
        Object retainedDraft = getLastNonConfigurationInstance();
        if (renderedSession == null && retainedDraft instanceof String) {
            pairCodeDraft = (String) retainedDraft;
        }
        if (savedInstanceState != null
                && savedInstanceState.getBoolean("connected") == (renderedSession != null)) {
            activeTab = Tab.values()[savedInstanceState.getInt("tab", activeTab.ordinal())];
            if (renderedDetailResource != null) detailScrollY = savedInstanceState.getInt("detailScrollY");
            for (Tab tab : Tab.values()) {
                scrollPositions[tab.ordinal()] = ScrollPosition.read(savedInstanceState, tab);
            }
        }
        applyTheme();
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
        if (detailView != null) detailView.releasePlayback();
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
        state.putInt("detailScrollY", detailScrollY);
        for (Tab tab : Tab.values()) {
            ScrollPosition position = scrollPositions[tab.ordinal()];
            if (position != null) position.save(state, tab);
        }
    }

    @Override
    public void onBackPressed() {
        if (renderedDetailResource != null) {
            MODEL.closeDetail();
            return;
        }
        Tab home = MODEL.session == null ? Tab.CONNECTION : Tab.LIBRARY;
        if (activeTab == home) super.onBackPressed();
        else selectTab(home);
    }

    static VideoPlayerActivity.VideoResource resolveVideo(String resourceId) {
        if (MODEL.session == null || MODEL.detailResource == null || MODEL.detail == null
                || !MODEL.detailResource.resourceId.equals(resourceId)
                || !"video".equals(MODEL.detail.mediaKind)) return null;
        return new VideoPlayerActivity.VideoResource(MODEL.session, MODEL.detail.name, MODEL.themePack);
    }

    static void videoSessionExpired(LanClient.Session session) {
        MODEL.mediaSessionExpired(session);
    }

    private void applyTheme() {
        renderedTheme = MODEL.themePack;
        colors = MobilePalette.of(renderedTheme, dark);
        ui = new MobileUi(this, colors);
        getWindow().setStatusBarColor(colors.surface);
        getWindow().setNavigationBarColor(colors.surface);
        scroll = null;

        LinearLayout shell = ui.column();
        shell.setBackgroundColor(colors.background);

        LinearLayout header = ui.row();
        header.setPaddingRelative(ui.dp(feedGutter()), 0, ui.dp(feedGutter()), 0);
        header.setMinimumHeight(ui.dp(48));
        header.setBackgroundColor(colors.surface);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.myhub_icon);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        header.addView(logo, new LinearLayout.LayoutParams(ui.dp(26), ui.dp(26)));
        TextView brand = ui.heading("myhub", 19);
        brand.setSingleLine(true);
        brand.setLetterSpacing(-0.015f);
        LinearLayout.LayoutParams brandParams = new LinearLayout.LayoutParams(WRAP, WRAP);
        brandParams.setMarginStart(ui.dp(6));
        header.addView(brand, brandParams);

        headerCenter = ui.row();
        headerCenter.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        headerCenter.setPaddingRelative(ui.dp(10), 0, ui.dp(8), 0);
        header.addView(headerCenter, new LinearLayout.LayoutParams(0, WRAP, 1));
        headerSummary = ui.liveText();
        headerSummary.setTextSize(12);
        headerSummary.setSingleLine(true);
        headerSummary.setEllipsize(TextUtils.TruncateAt.END);
        headerCenter.addView(headerSummary, new LinearLayout.LayoutParams(WRAP, WRAP));

        connectionBadge = ui.row();
        connectionBadge.setPadding(ui.dp(7), ui.dp(3), ui.dp(7), ui.dp(3));
        connectionDot = new View(this);
        connectionDot.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        connectionBadge.addView(connectionDot, new LinearLayout.LayoutParams(ui.dp(6), ui.dp(6)));
        connectionLabel = ui.text("", 12, colors.muted);
        connectionLabel.setSingleLine(true);
        connectionLabel.setTypeface(MEDIUM);
        LinearLayout.LayoutParams badgeLabel = new LinearLayout.LayoutParams(WRAP, WRAP);
        badgeLabel.setMarginStart(ui.dp(4));
        connectionBadge.addView(connectionLabel, badgeLabel);
        header.addView(connectionBadge, new LinearLayout.LayoutParams(WRAP, WRAP));

        refreshButton = ui.button("", false, view -> {
            resetScroll();
            MODEL.reload(activeTab == Tab.FAVORITES ? MODEL.favorites : MODEL.library);
        });
        refreshButton.setContentDescription("刷新资源");
        refreshButton.setTextColor(new ColorStateList(
                new int[][] { new int[] { -android.R.attr.state_enabled }, new int[0] },
                new int[] { colors.muted, colors.accentText }));
        ui.leadingIcon(refreshButton, Icon.REFRESH, 20, 0);
        refreshButton.setPaddingRelative(ui.dp(14), 0, ui.dp(14), 0);
        refreshButton.setBackground(ui.actionBackground(colors.surface, Color.TRANSPARENT, colors.primary, 8));
        LinearLayout.LayoutParams refreshParams = new LinearLayout.LayoutParams(ui.dp(48), WRAP);
        refreshParams.setMarginStart(ui.dp(4));
        header.addView(refreshButton, refreshParams);
        ui.add(shell, header, 0);
        ui.add(shell, ui.divider(0), 0);

        viewport = new FrameLayout(this);
        shell.addView(viewport, new LinearLayout.LayoutParams(MATCH, 0, 1));

        ui.add(shell, ui.divider(0), 0);
        navigation = new BottomNavigation(ui, Math.max(8, gutter(540) - 6), this::selectTab);
        ui.add(shell, navigation, 0);
        setContentView(shell);
        viewport.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (started) {
                restoreScroll();
                if (listingView != null) listingView.renderPreviews();
                if (detailView != null) {
                    ResourceViews.loadVisible(MODEL.covers, Collections.singletonList(detailView.cover),
                            detailCoverBounds);
                }
            }
            return true;
        });
    }

    private void render() {
        boolean sessionChanged = renderedSession != MODEL.session;
        boolean themeChanged = !renderedTheme.equals(MODEL.themePack);
        boolean detailChanged = renderedDetailResource != MODEL.detailResource;
        boolean favoritesUnavailable = activeTab == Tab.FAVORITES && !MODEL.favoritesEnabled;
        if (sessionChanged) {
            hideKeyboard();
            renderedSession = MODEL.session;
            activeTab = renderedSession == null ? Tab.CONNECTION : Tab.LIBRARY;
            pairCodeDraft = "";
            Arrays.fill(scrollPositions, null);
        } else if (detailChanged || themeChanged) {
            rememberScroll();
        }
        if (favoritesUnavailable) activeTab = MODEL.session == null ? Tab.CONNECTION : Tab.LIBRARY;
        if (sessionChanged || detailChanged) detailScrollY = 0;
        renderedDetailResource = MODEL.detailResource;
        if (themeChanged) applyTheme();
        if (sessionChanged || detailChanged || scroll == null || favoritesUnavailable) showScreen();
        navigation.render(activeTab, MODEL.favoritesEnabled);

        boolean connected = MODEL.session != null;
        boolean unavailable = connected && MODEL.connectionUnavailable;
        int color = unavailable ? colors.error : connected ? colors.accentText : colors.muted;
        connectionBadge.setBackground(ui.shape(unavailable ? colors.errorSurface
                : connected ? colors.primarySoft : colors.popover, Color.TRANSPARENT, 8));
        connectionDot.setBackground(ui.shape(connected && !unavailable ? colors.primary : color,
                Color.TRANSPARENT, 7));
        connectionLabel.setTextColor(color);
        ui.setStatus(connectionLabel, unavailable ? "暂不可用" : connected ? "已连接" : "未连接");

        if (connectionView != null) connectionView.render(MODEL);
        if (detailView != null) detailView.render(MODEL);
        if (search != null) {
            search.setEnabled(!MODEL.search.loading);
            searchButton.setEnabled(!MODEL.search.loading);
            typeFilter.setEnabled(!MODEL.search.loading);
        }
        if (libraryFilters != null) libraryFilters.render(MODEL.library.typeIndex, !MODEL.library.loading);
        refreshButton.setEnabled(!(activeTab == Tab.FAVORITES ? MODEL.favorites : MODEL.library).loading);
        if (listingView != null) listingView.render();
    }

    private void selectTab(Tab tab) {
        if (tab == Tab.FAVORITES && !MODEL.favoritesEnabled) return;
        boolean openFavorites = tab == Tab.FAVORITES && tab != activeTab;
        if (renderedDetailResource != null) {
            activeTab = tab;
            MODEL.closeDetail();
            if (openFavorites) MODEL.showFavorites();
            return;
        }
        if (tab == activeTab) return;
        rememberScroll();
        hideKeyboard();
        activeTab = tab;
        showScreen();
        if (openFavorites && !MODEL.favorites.loading) MODEL.showFavorites();
        else render();
    }

    private void rememberScroll() {
        if (scroll == null || scrollRestorePending) return;
        int y = scroll.getScrollY();
        if (renderedDetailResource != null) {
            detailScrollY = y;
            return;
        }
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
        if (renderedDetailResource != null) y = detailScrollY;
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
        if (detailView != null) detailView.releasePlayback();
        connectionView = null;
        search = null;
        typeFilter = null;
        searchButton = null;
        if (libraryFilters != null && libraryFilters.getParent() == headerCenter) {
            headerCenter.removeView(libraryFilters);
        }
        libraryFilters = null;
        listingView = null;
        detailView = null;
        boolean feed = renderedDetailResource == null && activeTab != Tab.CONNECTION && MODEL.session != null;
        refreshButton.setVisibility(feed && (activeTab == Tab.LIBRARY || activeTab == Tab.FAVORITES)
                ? View.VISIBLE : View.GONE);
        ui.setStatus(headerSummary, "");
        ScrollView newScroll = new ScrollView(this);
        newScroll.setFillViewport(true);
        if (Build.VERSION.SDK_INT >= 28) {
            newScroll.setAccessibilityPaneTitle(renderedDetailResource == null ? activeTab.title : "资源详情");
        }
        scroll = newScroll;
        scrollRestorePending = true;

        content = ui.column();
        int horizontal = ui.dp(feed ? feedGutter() : gutter());
        int top = feed ? 2 : wideLayout ? 12 : 17;
        int bottom = feed ? 10 : wideLayout ? 16 : 22;
        content.setPadding(horizontal, ui.dp(top), horizontal, ui.dp(bottom));
        content.setFocusableInTouchMode(true);
        scroll.addView(content, new ScrollView.LayoutParams(MATCH, WRAP));
        viewport.removeAllViews();
        viewport.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));

        if (renderedDetailResource != null) {
            detailView = new ResourceViews.Detail(ui, renderedDetailResource, MODEL::closeDetail,
                    MODEL::retryDetail, MODEL::toggleFavorite, MODEL::mediaSessionExpired,
                    resourceId -> startActivity(VideoPlayerActivity.intent(this, resourceId)));
            ui.add(content, detailView, 0);
        } else if (activeTab == Tab.CONNECTION) {
            connectionView = new ConnectionView(ui, MODEL, wideLayout, pairCodeDraft,
                    value -> pairCodeDraft = value, (address, code) -> {
                        hideKeyboard();
                        MODEL.pair(address, code);
                    });
            ui.add(content, connectionView, 0);
        } else if (MODEL.session == null) {
            ui.add(content, ui.heading(activeTab.title, 27), 0);
            ui.add(content, emptyCard(activeTab.icon), 14);
        } else if (activeTab == Tab.LIBRARY) {
            buildLibrary();
        } else if (activeTab == Tab.FAVORITES) {
            listingView = new ResultsView(MODEL.favorites, headerSummary);
        } else {
            buildSearch();
        }

        if (getCurrentFocus() == null) content.requestFocus();
    }

    private void buildLibrary() {
        libraryFilters = new CategoryFilterView(ui, typeIndex -> {
            if (MODEL.library.loading) return;
            resetScroll();
            MODEL.filterLibrary(typeIndex);
        });
        if (shortFeed) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, 1);
            params.setMarginEnd(ui.dp(8));
            headerCenter.addView(libraryFilters, 0, params);
        } else {
            ui.add(content, libraryFilters, 0);
        }
        listingView = new ResultsView(MODEL.library, headerSummary);
    }

    private void buildSearch() {
        search = ui.entry("输入资源名称", InputType.TYPE_CLASS_TEXT, MobileModel.QUERY_LIMIT);
        search.setText(MODEL.queryDraft);
        ui.observeText(search, value -> MODEL.queryDraft = value);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        search.setOnEditorActionListener((view, action, event) ->
                view == search && ui.handleSubmit(action, event, searchButton));
        searchButton = ui.button("搜索", true, view -> submitSearch());
        ui.leadingIcon(searchButton, Icon.SEARCH, 16, 6);
        LinearLayout.LayoutParams searchAction = new LinearLayout.LayoutParams(WRAP, WRAP);
        searchAction.setMarginStart(ui.dp(8));

        typeFilter = new Spinner(this, Spinner.MODE_DROPDOWN);
        typeFilter.setId(View.generateViewId());
        typeFilter.setMinimumHeight(ui.dp(48));
        typeFilter.setContentDescription("资源类型");
        typeFilter.setPadding(ui.dp(3), 0, ui.dp(10), 0);
        typeFilter.setBackgroundTintList(ColorStateList.valueOf(colors.primary));
        typeFilter.setPopupBackgroundDrawable(ui.shape(colors.popover, colors.border, 8));
        ArrayAdapter<String> filterItems = new ArrayAdapter<String>(
                this, android.R.layout.simple_spinner_item, MobileModel.TYPE_LABELS) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                TextView item = (TextView) super.getView(position, convertView, parent);
                item.setTextSize(14);
                item.setSingleLine(true);
                item.setEllipsize(TextUtils.TruncateAt.END);
                item.setTextColor(colors.ink);
                return item;
            }

            @Override
            public View getDropDownView(int position, View convertView, ViewGroup parent) {
                TextView item = (TextView) super.getDropDownView(position, convertView, parent);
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

        LinearLayout searchRow = ui.row();
        searchRow.addView(search, new LinearLayout.LayoutParams(0, WRAP, 1));
        Configuration configuration = getResources().getConfiguration();
        boolean inlineType = configuration.screenWidthDp >= 360 * Math.max(1f, configuration.fontScale);
        if (inlineType) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(WRAP, WRAP);
            params.setMarginStart(ui.dp(6));
            searchRow.addView(typeFilter, params);
        }
        searchRow.addView(searchButton, searchAction);
        ui.add(content, searchRow, 0);
        if (!inlineType) {
            content.addView(typeFilter, new LinearLayout.LayoutParams(WRAP, WRAP));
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
        private final int columns = feedColumns();
        private final int maxCoverHeight = shortFeed ? 83
                : getResources().getConfiguration().screenWidthDp >= 600 ? 128 : 95;
        private final List<View> resourceRows = new ArrayList<>();
        private final List<ResourceViews.Cover> previews = new ArrayList<>();
        private final Rect visibleBounds = new Rect();
        private LanClient.Page paintedPage;

        ResultsView(MobileModel.Listing listing, TextView headerSummary) {
            this.listing = listing;
            summary = headerSummary == null ? ui.liveText() : headerSummary;
            if (headerSummary == null) {
                summary.setTextSize(12);
                summary.setPaddingRelative(ui.dp(4), ui.dp(4), ui.dp(4), 0);
                ui.add(content, summary, 0);
            }

            feedback = ui.card(14);
            feedbackText = ui.liveText();
            ui.add(feedback, feedbackText, 0);
            retry = ui.button("重试", false, view -> MODEL.reload(listing));
            ui.add(feedback, retry, 9);
            ui.add(content, feedback, 12);

            group = ui.column();
            ui.add(content, group, 5);

            pager = ui.row();
            previous = ui.button("上一页", false, view -> changePage(-1));
            pager.addView(previous, new LinearLayout.LayoutParams(WRAP, WRAP));
            pageIndicator = ui.text("", 13, colors.muted);
            pageIndicator.setGravity(Gravity.CENTER);
            pager.addView(pageIndicator, new LinearLayout.LayoutParams(0, WRAP, 1));
            next = ui.button("下一页", false, view -> changePage(1));
            pager.addView(next, new LinearLayout.LayoutParams(WRAP, WRAP));
            ui.add(content, pager, 12);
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
                summaryText = "正在读取…";
            } else if (failed) {
                message = listing.error;
            } else if (page == null) {
                message = "输入名称或选择类型，查找电脑上的资源。";
            } else {
                boolean favorites = listing == MODEL.favorites;
                summaryText = "共 " + page.total + (favorites ? " 项收藏" : " 项资源");
                if (page.total == 0) {
                    if (favorites) message = "暂无收藏。";
                    else message = library && listing.typeIndex == 0 ? "资源库暂无资源。" : "没有匹配的资源。";
                }
            }
            ui.setStatus(summary, summaryText);
            ui.setStatus(feedbackText, message);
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
                LinearLayout row = ui.row();
                row.setGravity(Gravity.TOP);
                for (int column = 0; column < columns; column++) {
                    int resourceIndex = index + column;
                    View cell = resourceIndex < items.size()
                            ? resourceCard(items.get(resourceIndex)) : new View(MainActivity.this);
                    LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, 1);
                    if (column > 0) params.setMarginStart(ui.dp(GRID_GAP_DP));
                    row.addView(cell, params);
                }
                ui.add(group, row, index == 0 ? 0 : GRID_GAP_DP);
                resourceRows.add(row);
            }
        }

        private View resourceCard(LanClient.Resource resource) {
            ResourceViews.Card card = new ResourceViews.Card(ui, resource, maxCoverHeight, () -> {
                hideKeyboard();
                MODEL.openDetail(resource);
            });
            if (card.cover.coverId != null) previews.add(card.cover);
            return card;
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
            ResourceViews.loadVisible(MODEL.covers, previews, visibleBounds);
        }
    }

    private LinearLayout emptyCard(Icon icon) {
        LinearLayout panel = ui.card(16);
        LinearLayout top = ui.row();
        IconView cue = new IconView(this, icon, colors.primary, 23);
        cue.setBackground(ui.shape(colors.primarySoft, Color.TRANSPARENT, 9));
        top.addView(cue, new LinearLayout.LayoutParams(ui.dp(45), ui.dp(45)));
        LinearLayout details = ui.weightedColumn(top, 1, 11);
        TextView headline = ui.text("尚未连接电脑", 16, colors.ink);
        headline.setTypeface(MEDIUM);
        ui.add(details, headline, 0);
        ui.add(details, ui.text("配对后即可访问电脑上的资源。", 14, colors.muted), 3);
        ui.add(panel, top, 0);
        ui.add(panel, ui.button("去连接", true, view -> selectTab(Tab.CONNECTION)), 13);
        return panel;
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

    private int feedGutter() {
        int width = getResources().getConfiguration().screenWidthDp;
        return Math.max(FEED_GUTTER_DP, (width - WIDE_CONTENT_MAX_DP) / 2);
    }

    private int feedColumns() {
        int width = getResources().getConfiguration().screenWidthDp - 2 * feedGutter();
        if (width >= 720) return 4;
        if (width >= 530) return 3;
        return width >= 288 ? 2 : 1;
    }

    private int gutter(int contentMaxWidth) {
        return Math.max(18, (getResources().getConfiguration().screenWidthDp - contentMaxWidth) / 2);
    }

}
