package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Rect;
import android.graphics.drawable.StateListDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

import io.github.sukeyase.myhub.mobile.BottomNavigation.Tab;
import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

public final class MainActivity extends Activity {
    static final MobileModel MODEL = new MobileModel();
    private static final int WIDE_LAYOUT_MIN_DP = 640;
    private static final int WIDE_CONTENT_MAX_DP = 920;
    private static final int FEED_GUTTER_DP = 12;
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
    private boolean restoreSearchFocus;
    private boolean settingsOpen;
    private boolean appearanceExpanded;
    private int settingsScrollY;
    private int lastRecordedScrollY;
    private Tab activeTab;
    private LanClient.Session renderedSession;
    private MobileModel.ExplorePage renderedExplore;
    private ResourceViews.Detail detailView;
    private final Rect detailCoverBounds = new Rect();
    private FrameLayout viewport;
    private ScrollView scroll;
    private LinearLayout content;
    private LinearLayout appBar;
    private LinearLayout toolbar;
    private LinearLayout categories;
    private FrameLayout navigationDivider;
    private MiniAudioBarView miniAudioBar;
    private final Runnable onAudioChanged = this::renderAudio;
    private BottomNavigation navigation;

    private String pairCodeDraft = "";
    private ConnectionView connectionView;
    private HomeView homeView;
    private SettingsView settingsView;
    private CategoryBrowserView categoryBrowser;
    private CollectionBrowserView collectionBrowser;
    private MobileModel.CollectionListing mappedCollectionListing;
    private LanClient.CollectionPage mappedCollectionSource;
    private boolean mappedFolderCapability;
    private boolean mappedGroupCapability;
    private CollectionBrowserView.PageData mappedCollectionPage;

    private EditText search;
    private Button searchButton;
    private Button refreshButton;
    private Button connectionWarning;
    private CategoryFilterView typeFilters;
    private ResultsView listingView;
    private boolean renderedFavoritesEnabled;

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

        MODEL.initAppearance(this);
        MODEL.initPlaybackHistory(this);
        renderedSession = MODEL.session;
        renderedExplore = MODEL.explorePage;
        renderedFavoritesEnabled = MODEL.favoritesEnabled;
        activeTab = Tab.HOME;
        Object retainedDraft = getLastNonConfigurationInstance();
        if (renderedSession == null && retainedDraft instanceof String) {
            pairCodeDraft = (String) retainedDraft;
        }
        if (savedInstanceState != null) {
            settingsOpen = savedInstanceState.getBoolean("settingsOpen");
            appearanceExpanded = savedInstanceState.getBoolean("appearanceExpanded");
            settingsScrollY = savedInstanceState.getInt("settingsScrollY");
            if (savedInstanceState.getBoolean("connected") == (renderedSession != null)) {
                for (Tab tab : Tab.values()) {
                    if (tab.name().equals(savedInstanceState.getString("activeTab"))) activeTab = tab;
                    scrollPositions[tab.ordinal()] = ScrollPosition.read(savedInstanceState, tab);
                }
                restoreSearchFocus = savedInstanceState.getBoolean("searchFocused");
            }
        }
        applyTheme();
        if (savedInstanceState == null) consumePairLink(getIntent());
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        consumePairLink(intent);
    }

    private void consumePairLink(android.content.Intent intent) {
        if (intent == null || !android.content.Intent.ACTION_VIEW.equals(intent.getAction())) return;
        String data = intent.getDataString();
        intent.setData(null);
        if (data == null || MODEL.session != null || MODEL.pairing || MODEL.disconnecting) return;
        PairLink link = PairLink.parse(data);
        settingsOpen = false;
        if (activeTab == Tab.CONNECTION) showScreen();
        else selectTab(Tab.CONNECTION);
        if (link == null) {
            MODEL.pairMessage = "配对链接无效，请在电脑端重新生成链接。";
            MODEL.pairMessageIsError = true;
        } else {
            MODEL.pair(link.endpoint, link.code);
        }
        render();
    }

    @Override
    public void finish() {
        if (MODEL.audio != null) MODEL.audio.close();
        super.finish();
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
        MODEL.audio.attach(onAudioChanged);
        invalidatePreviews();
    }

    @Override
    protected void onStop() {
        started = false;
        if (isFinishing() && MODEL.audio != null) MODEL.audio.close();
        MODEL.covers.detach(onCoversChanged);
        MODEL.detach(onStateChanged);
        MODEL.audio.detach(onAudioChanged);
        MODEL.cancelVisualPreparation();
        super.onStop();
    }

    private void invalidatePreviews() {
        if (scroll != null) scroll.invalidate();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        rememberScroll();
        state.putString("activeTab", activeTab.name());
        state.putBoolean("connected", renderedSession != null);
        state.putBoolean("searchFocused", restoreSearchFocus || (search != null && search.hasFocus()));
        state.putBoolean("settingsOpen", settingsOpen);
        state.putBoolean("appearanceExpanded", appearanceExpanded);
        state.putInt("settingsScrollY", settingsScrollY);
        for (Tab tab : Tab.values()) {
            ScrollPosition position = scrollPositions[tab.ordinal()];
            if (position != null) position.save(state, tab);
        }
    }

    @Override
    public void onBackPressed() {
        if (settingsOpen) {
            closeSettings();
            return;
        }
        if (renderedExplore != null) {
            MODEL.backFromExplore();
            return;
        }
        if (activeTab == Tab.HOME) super.onBackPressed();
        else selectTab(Tab.HOME);
    }

    static VideoPlayerActivity.VideoResource resolveVideo(String resourceId) {
        VideoPlayerActivity.VideoResource collectionVideo = MODEL.collectionVideo;
        if (collectionVideo != null && collectionVideo.session == MODEL.session
                && collectionVideo.resource.resourceId.equals(resourceId)) return collectionVideo;
        if (MODEL.session == null || MODEL.detailResource == null || MODEL.detail == null
                || !MODEL.detailResource.resourceId.equals(resourceId)
                || !"video".equals(MODEL.detail.mediaKind)) return null;
        return new VideoPlayerActivity.VideoResource(MODEL.session, MODEL.detailResource,
                MODEL.detail, MODEL.themePack);
    }

    static void videoSessionExpired(LanClient.Session session) {
        MODEL.mediaSessionExpired(session);
    }

    private void configureSystemBars() {
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attributes);
            window.setNavigationBarDividerColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(dark ? 0 : lightBars, lightBars);
            }
        } else {
            int layout = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            int lightBars = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            window.getDecorView().setSystemUiVisibility(layout | (dark ? 0 : lightBars));
        }
    }

    private void applyTheme() {
        renderedTheme = MODEL.themePack;
        colors = MobilePalette.of(renderedTheme, dark);
        ui = new MobileUi(this, colors);
        configureSystemBars();
        scroll = null;

        LinearLayout shell = ui.column();
        shell.setBackgroundColor(colors.surface);

        appBar = ui.column();
        appBar.setBackgroundColor(colors.surface);
        toolbar = ui.row();
        toolbar.setMinimumHeight(ui.dp(52));
        ui.add(appBar, toolbar, 0);
        categories = ui.column();
        categories.setPaddingRelative(ui.dp(feedGutter()), 0, ui.dp(feedGutter()), 0);
        ui.add(appBar, categories, 0);
        ui.add(appBar, ui.divider(0), 0);
        ui.add(shell, appBar, 0);

        viewport = new FrameLayout(this);
        viewport.setBackgroundColor(colors.background);
        shell.addView(viewport, new LinearLayout.LayoutParams(MATCH, 0, 1));

        miniAudioBar = new MiniAudioBarView(ui, MODEL.audio, shortFeed);
        ui.add(shell, miniAudioBar, 0);
        renderAudio();
        navigationDivider = ui.divider(0);
        ui.add(shell, navigationDivider, 0);
        navigation = new BottomNavigation(ui, Math.max(8, gutter(540) - 6), shortFeed, this::selectTab);
        ui.add(shell, navigation, 0);
        shell.setOnApplyWindowInsetsListener((view, insets) -> {
            int left;
            int top;
            int right;
            int bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                left = safe.left;
                top = safe.top;
                right = safe.right;
                bottom = safe.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
                if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                    left = Math.max(left, insets.getDisplayCutout().getSafeInsetLeft());
                    top = Math.max(top, insets.getDisplayCutout().getSafeInsetTop());
                    right = Math.max(right, insets.getDisplayCutout().getSafeInsetRight());
                    bottom = Math.max(bottom, insets.getDisplayCutout().getSafeInsetBottom());
                }
            }
            view.setPadding(left, 0, right, bottom);
            appBar.setPadding(0, top, 0, 0);
            return Build.VERSION.SDK_INT >= 30 ? WindowInsets.CONSUMED
                    : insets.consumeSystemWindowInsets();
        });
        setContentView(shell);
        shell.requestApplyInsets();
        viewport.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (started) {
                restoreScroll();
                if (listingView != null) {
                    listingView.restoreRefreshScroll();
                    listingView.renderPreviews();
                }
                if (homeView != null) homeView.renderPreviews(MODEL.covers);
                if (collectionBrowser != null) collectionBrowser.renderPreviews(MODEL.covers);
                if (detailView != null) {
                    ResourceViews.loadVisible(MODEL.covers, detailView.covers(), detailCoverBounds);
                }
            }
            return true;
        });
    }

    private void renderAudio() {
        if (miniAudioBar != null) miniAudioBar.render();
    }

    private void render() {
        renderAudio();
        boolean sessionChanged = renderedSession != MODEL.session;
        boolean themeChanged = !renderedTheme.equals(MODEL.themePack);
        boolean exploreChanged = renderedExplore != MODEL.explorePage;
        boolean favoritesChanged = renderedFavoritesEnabled != MODEL.favoritesEnabled;
        if (sessionChanged) {
            if (settingsOpen) rememberScroll();
            hideKeyboard();
            renderedSession = MODEL.session;
            activeTab = renderedSession == null ? Tab.CONNECTION : Tab.HOME;
            pairCodeDraft = "";
            restoreSearchFocus = false;
            Arrays.fill(scrollPositions, null);
        } else if (exploreChanged || themeChanged) {
            rememberScroll();
            if (themeChanged && search != null && search.hasFocus()) restoreSearchFocus = true;
        }
        renderedExplore = MODEL.explorePage;
        renderedFavoritesEnabled = MODEL.favoritesEnabled;
        if (themeChanged) applyTheme();
        if (sessionChanged || exploreChanged || scroll == null
                || (favoritesChanged && activeTab == Tab.FAVORITES && !settingsOpen && renderedExplore == null)) {
            showScreen();
        }
        navigation.render(activeTab);

        if (connectionWarning != null) {
            connectionWarning.setVisibility(MODEL.connectionUnavailable ? View.VISIBLE : View.GONE);
        }
        if (connectionView != null) connectionView.render(MODEL);
        if (homeView != null) homeView.render(MODEL);
        if (settingsView != null) settingsView.render(MODEL, appearanceExpanded);
        if (categoryBrowser != null) categoryBrowser.render(MODEL.homeCategories,
                MODEL.folderBrowseEnabled, MODEL.mediaGroupsEnabled);
        if (detailView != null) detailView.render(MODEL);
        if (search != null) {
            search.setEnabled(!MODEL.search.loading);
            searchButton.setEnabled(!MODEL.search.loading);
        }
        if (typeFilters != null) typeFilters.render(MODEL.search.typeIndex, !MODEL.search.loading);
        if (refreshButton != null) {
            if (detailView != null) {
                refreshButton.setEnabled(MODEL.canRefreshDetail());
            } else if (collectionBrowser != null && renderedExplore != null
                    && renderedExplore.collections != null) {
                refreshButton.setEnabled(!renderedExplore.collections.loading
                        && !renderedExplore.collections.readerLoading);
            } else refreshButton.setEnabled(listingView == null
                    ? !MODEL.homeLoading && (MODEL.homeEnabled || !MODEL.library.loading)
                    : !listingView.listing.loading);
        }
        if (listingView != null) listingView.render();
        if (collectionBrowser != null && renderedExplore != null && renderedExplore.collections != null) {
            MobileModel.CollectionListing listing = renderedExplore.collections;
            collectionBrowser.render(collectionViewPage(listing), listing.loading || listing.readerLoading, listing.error,
                    () -> MODEL.reloadCollections(listing));
            renderCollectionFilters(listing);
        }
        if (favoritesChanged && renderedFavoritesEnabled && activeTab == Tab.FAVORITES
                && MODEL.favorites.page == null && !MODEL.favorites.loading) {
            MODEL.showFavorites();
        }
    }

    private void selectTab(Tab tab) {
        boolean openFavorites = tab == Tab.FAVORITES && tab != activeTab && MODEL.favoritesEnabled;
        if (renderedExplore != null) {
            activeTab = tab;
            MODEL.closeExplore();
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

    private void openSettings() {
        MODEL.cancelVisualPreparation();
        rememberScroll();
        restoreSearchFocus = search != null && search.hasFocus();
        hideKeyboard();
        settingsOpen = true;
        showScreen();
        render();
    }

    private void closeSettings() {
        rememberScroll();
        settingsOpen = false;
        showScreen();
        render();
    }

    private void openConnectionFromSettings() {
        rememberScroll();
        settingsOpen = false;
        restoreSearchFocus = false;
        activeTab = Tab.CONNECTION;
        showScreen();
        render();
    }

    private void rememberScroll() {
        if (scroll == null || scrollRestorePending) return;
        int y = scroll.getScrollY();
        if (settingsOpen) {
            settingsScrollY = y;
            return;
        }
        if (renderedExplore != null) {
            renderedExplore.scrollY = y;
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
        int y;
        if (settingsOpen) {
            y = settingsScrollY;
        } else if (renderedExplore != null) {
            y = renderedExplore.scrollY;
            if (y > 0 && (MODEL.detailLoading || MODEL.detailSimilarLoading
                    || (listingView != null && listingView.listing.loading && listingView.listing.page == null)
                    || (renderedExplore.collections != null && renderedExplore.collections.loading))) return;
        } else {
            ScrollPosition position = scrollPositions[activeTab.ordinal()];
            if (position != null && position.y > 0 && listingView != null
                    && listingView.listing.loading && listingView.listing.page == null) return;
            y = position == null ? 0 : listingView == null
                    ? position.y : listingView.resolveScroll(position);
        }
        scroll.scrollTo(0, y);
        lastRecordedScrollY = scroll.getScrollY();
        scrollRestorePending = false;
    }

    private void resetScroll() {
        if (renderedExplore == null) scrollPositions[activeTab.ordinal()] = null;
        else renderedExplore.scrollY = 0;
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
        connectionView = null;
        homeView = null;
        categoryBrowser = null;
        collectionBrowser = null;
        settingsView = null;
        search = null;
        searchButton = null;
        refreshButton = null;
        connectionWarning = null;
        typeFilters = null;
        listingView = null;
        detailView = null;
        boolean exploring = !settingsOpen && renderedExplore != null;
        boolean inDetail = exploring && renderedExplore.resource != null;
        boolean inCollection = exploring && renderedExplore.collections != null;
        boolean inTag = exploring && !inDetail && !inCollection;
        boolean landing = !settingsOpen && !exploring && activeTab == Tab.HOME;
        boolean feed = inTag || landing || (!settingsOpen && !exploring
                && (activeTab == Tab.SEARCH || activeTab == Tab.FAVORITES) && MODEL.session != null);
        int barColor = landing || settingsOpen ? colors.background : colors.surface;
        appBar.setBackgroundColor(barColor);
        navigation.setVisibility(exploring || settingsOpen ? View.GONE : View.VISIBLE);
        navigationDivider.setVisibility(exploring || settingsOpen ? View.GONE : View.VISIBLE);
        toolbar.removeAllViews();
        int toolbarGutter = ui.dp(inDetail ? gutter() : feedGutter());
        toolbar.setPaddingRelative(toolbarGutter, ui.dp(2), toolbarGutter, ui.dp(2));
        categories.removeAllViews();
        categories.setVisibility(View.GONE);

        ScrollView newScroll = new ScrollView(this);
        newScroll.setFillViewport(true);
        if (feed) newScroll.setVerticalScrollBarEnabled(false);
        if (Build.VERSION.SDK_INT >= 28) {
            newScroll.setAccessibilityPaneTitle(settingsOpen ? "设置"
                    : inDetail ? "资源详情" : inTag ? renderedExplore.listing.title
                    : inCollection ? renderedExplore.collections.title() : activeTab.title);
        }
        scroll = newScroll;
        scrollRestorePending = true;

        content = ui.column();
        int horizontal = ui.dp(feed ? feedGutter() : gutter());
        int top = feed ? 6 : wideLayout ? 12 : 16;
        int bottom = feed ? shortFeed ? 8 : 16 : wideLayout ? 16 : 22;
        content.setPadding(horizontal, ui.dp(top), horizontal, ui.dp(bottom));
        content.setFocusableInTouchMode(true);
        scroll.addView(content, new ScrollView.LayoutParams(MATCH, WRAP));
        viewport.removeAllViews();
        viewport.addView(scroll, new FrameLayout.LayoutParams(MATCH, MATCH));

        if (settingsOpen) {
            toolbarAction(Icon.BACK, "返回", view -> closeSettings());
            addTitle("设置");
            settingsView = new SettingsView(ui, dark, appearanceExpanded, appVersion(),
                    expanded -> {
                        appearanceExpanded = expanded;
                        settingsView.render(MODEL, appearanceExpanded);
                    }, MODEL::setAppearanceMode, MODEL::setPlaybackMode, this::openConnectionFromSettings);
            ui.add(content, settingsView, 0);
        } else if (inDetail) {
            toolbarAction(Icon.BACK, "返回", view -> MODEL.backFromExplore());
            addTitle("资源详情");
            refreshButton = toolbarAction(Icon.REFRESH, "刷新详情", view -> MODEL.retryDetail());
            detailView = new ResourceViews.Detail(ui, renderedExplore.resource,
                    MODEL::retryDetail, MODEL::toggleFavorite, () -> MODEL.playAudio(activeTab),
                    resourceId -> {
                        MODEL.collectionVideo = null;
                        launchVideo(resourceId);
                    }, this::openCurrentReader,
                    MODEL::openTag, MODEL::openDetail, MODEL::retrySimilar);
            ui.add(content, detailView, 0);
        } else if (inTag) {
            toolbarAction(Icon.BACK, "返回", view -> MODEL.backFromExplore());
            addTitle(renderedExplore.listing.title);
            addRefresh(renderedExplore.listing, "刷新资源");
            listingView = new ResultsView(renderedExplore.listing);
        } else if (inCollection) {
            MobileModel.CollectionListing listing = renderedExplore.collections;
            toolbarAction(Icon.BACK, "返回", view -> MODEL.backFromExplore());
            addTitle(listing.title());
            addConnectionWarning();
            addRefreshCollections(listing, "刷新内容");
            collectionBrowser = new CollectionBrowserView(ui, feedColumns(), new CollectionBrowserView.Listener() {
                @Override public void onBack() { MODEL.backFromExplore(); }
                @Override public void onBreadcrumb(int index) { MODEL.backToCollectionBreadcrumb(index); }
                @Override public void onOpenCollection(CollectionBrowserView.Entry entry) {
                    MODEL.openCollection(entry.kind, entry.title, entry.collectionId);
                }
                @Override public void onOpenResource(CollectionBrowserView.Entry entry) {
                    openCollectionResource(listing, entry);
                }
                @Override public void onFilter(String value) {
                    resetScroll();
                    MODEL.filterCollections(listing, value);
                }
                @Override public void onPage(int page) {
                    resetScroll();
                    MODEL.goToCollections(listing, page);
                }
            });
            ui.add(content, collectionBrowser, 0);
        } else if (landing) {
            buildHome();
        } else if (activeTab == Tab.CONNECTION) {
            addBrand(true);
            toolbar.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1));
            addSettingsButton();
            connectionView = new ConnectionView(ui, MODEL, wideLayout, pairCodeDraft,
                    value -> pairCodeDraft = value, (address, code) -> {
                        hideKeyboard();
                        MODEL.pair(address, code);
                    });
            ui.add(content, connectionView, 0);
        } else if (MODEL.session == null) {
            addTitle(activeTab.title);
            addSettingsButton();
            ui.add(content, emptyCard(), 0);
        } else if (activeTab == Tab.CATEGORIES) {
            addTitle("分类");
            addConnectionWarning();
            addSettingsButton();
            categoryBrowser = new CategoryBrowserView(ui, feedColumns(), MODEL::openType,
                    MODEL::openCategory, () -> MODEL.openCollections("", ""),
                    category -> MODEL.openCollections(category.id, category.title));
            ui.add(content, categoryBrowser, 0);
        } else if (activeTab == Tab.FAVORITES) {
            addTitle(activeTab.title);
            addConnectionWarning();
            if (MODEL.favoritesEnabled) {
                addRefresh(MODEL.favorites, "刷新收藏");
                listingView = new ResultsView(MODEL.favorites);
            } else {
                LinearLayout status = ui.card(14);
                ui.add(status, ui.text("当前电脑端未启用手机收藏。", 14, colors.muted), 0);
                ui.add(content, status, 0);
            }
            addSettingsButton();
        } else {
            buildSearch();
        }

        content.requestFocus();
        if (!settingsOpen) {
            if (restoreSearchFocus && search != null) focusSearch(false);
            restoreSearchFocus = false;
        }
    }

    private void buildHome() {
        addBrand(true);
        toolbar.addView(new View(this), new LinearLayout.LayoutParams(0, 0, 1));
        if (MODEL.session != null) {
            addConnectionWarning();
            refreshButton = toolbarAction(Icon.REFRESH, "刷新推荐", view -> MODEL.refreshHome());
        }
        addSettingsButton();
        homeView = new HomeView(ui, renderedTheme, dark, shortFeed, feedColumns(), MODEL::openDetail,
                MODEL::openLocalPlayback, MODEL::openDetail,
                () -> selectTab(Tab.CONNECTION), MODEL::refreshHome, () -> selectTab(Tab.CATEGORIES));
        ui.add(content, homeView, 0);
    }

    private String appVersion() {
        try {
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return version == null ? "" : version;
        } catch (PackageManager.NameNotFoundException error) {
            return "";
        }
    }

    private void addSettingsButton() {
        toolbarAction(Icon.SETTINGS, "设置", view -> openSettings());
    }

    private void buildSearch() {
        search = ui.entry("搜资源", InputType.TYPE_CLASS_TEXT, MobileModel.QUERY_LIMIT);
        search.setText(MODEL.queryDraft);
        ui.observeText(search, value -> MODEL.queryDraft = value);
        StateListDrawable queryBackground = new StateListDrawable();
        queryBackground.addState(new int[] { android.R.attr.state_focused },
                ui.shape(colors.input, colors.primary, 16));
        queryBackground.addState(new int[0], ui.shape(colors.input, colors.border, 16));
        search.setBackground(queryBackground);
        ui.leadingIcon(search, Icon.SEARCH, 19, 9);
        search.setCompoundDrawableTintList(ColorStateList.valueOf(colors.muted));
        search.setImeOptions(EditorInfo.IME_ACTION_DONE);
        search.setOnEditorActionListener((view, action, event) ->
                view == search && ui.handleSubmit(action, event, searchButton));
        toolbar.addView(search, new LinearLayout.LayoutParams(
                shortFeed ? ui.dp(244) : 0, WRAP, shortFeed ? 0 : 1));
        searchButton = ui.button("搜索", true, view -> submitSearch(MODEL.search.typeIndex));
        searchButton.setSingleLine(true);
        searchButton.setBackground(ui.actionBackground(colors.primary, Color.TRANSPARENT, colors.onPrimary, 16));
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(WRAP, WRAP);
        actionParams.setMarginStart(ui.dp(8));
        toolbar.addView(searchButton, actionParams);

        addConnectionWarning();
        addSettingsButton();
        addCategories(new CategoryFilterView(ui, this::submitSearch));
        listingView = new ResultsView(MODEL.search);
    }

    private void addBrand(boolean showWordmark) {
        LinearLayout brand = ui.row();
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.myhub_icon);
        logo.setImportantForAccessibility(showWordmark ? View.IMPORTANT_FOR_ACCESSIBILITY_NO
                : View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        logo.setContentDescription("myhub");
        brand.addView(logo, new LinearLayout.LayoutParams(ui.dp(30), ui.dp(30)));
        if (showWordmark) {
            TextView wordmark = ui.heading("MyHub", 21);
            wordmark.setSingleLine(true);
            wordmark.setLetterSpacing(-0.025f);
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(WRAP, WRAP);
            params.setMarginStart(ui.dp(6));
            brand.addView(wordmark, params);
        }
        toolbar.addView(brand, new LinearLayout.LayoutParams(WRAP, WRAP));
    }

    private void addTitle(String title) {
        TextView heading = ui.heading(title, 23);
        heading.setSingleLine(true);
        heading.setEllipsize(TextUtils.TruncateAt.END);
        toolbar.addView(heading, new LinearLayout.LayoutParams(0, WRAP, 1));
    }

    private void addCategories(CategoryFilterView filters) {
        typeFilters = filters;
        if (shortFeed) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, WRAP, 1);
            params.setMarginStart(ui.dp(10));
            toolbar.addView(typeFilters, params);
        } else {
            categories.setVisibility(View.VISIBLE);
            ui.add(categories, typeFilters, 0);
        }
    }

    private void addConnectionWarning() {
        connectionWarning = toolbarAction(Icon.LINK, "电脑暂不可用，查看连接",
                view -> selectTab(Tab.CONNECTION));
        connectionWarning.setTextColor(colors.error);
        connectionWarning.setCompoundDrawableTintList(connectionWarning.getTextColors());
        connectionWarning.setVisibility(View.GONE);
    }

    private void addRefresh(MobileModel.Listing listing, String label) {
        refreshButton = toolbarAction(Icon.REFRESH, label, view -> MODEL.reload(listing));
    }

    private void addRefreshCollections(MobileModel.CollectionListing listing, String label) {
        refreshButton = toolbarAction(Icon.REFRESH, label, view -> {
            resetScroll();
            MODEL.reloadCollections(listing);
        });
    }

    private void launchVideo(String resourceId) {
        if (started && !isFinishing() && !isDestroyed()) {
            startActivity(VideoPlayerActivity.intent(this, resourceId));
        }
    }

    private void openCurrentReader() {
        LanClient.Session session = MODEL.session;
        LanClient.Detail detail = MODEL.detail;
        LanClient.Resource resource = MODEL.detailResource;
        if (session == null || !session.visualReaderEnabled || detail == null || resource == null) return;
        if ("text".equals(detail.readerKind)) {
            NovelReaderActivity.open(this, new LanReaderSource.Novel(MODEL, session, resource, detail));
        } else if (LanReaderSource.isVisual(detail.readerKind)) {
            openVisual(new LanReaderSource.Visual(MODEL, session, resource, detail.readerKind,
                    "", detail.name), null);
        }
    }

    private void openCollectionResource(MobileModel.CollectionListing listing, CollectionBrowserView.Entry entry) {
        LanClient.Session session = MODEL.session;
        LanClient.Resource resource = entry.resource;
        if (session == null || resource == null || listing.loading) return;
        if (session.visualReaderEnabled && "group".equals(listing.currentKind())) {
            if (LanReaderSource.isVisual(entry.readerKind)) {
                openVisual(new LanReaderSource.Visual(MODEL, session, resource, entry.readerKind,
                        listing.currentId(), listing.title()), listing);
                return;
            }
        }
        if ("video".equals(resource.type) && ("group".equals(listing.currentKind())
                || "folder".equals(listing.currentKind()))) {
            MODEL.cancelVisualPreparation();
            MODEL.openCollectionVideo(listing, resource, () -> launchVideo(resource.resourceId),
                    this::readerUnavailable);
            return;
        }
        MODEL.cancelVisualPreparation();
        if (!listing.readerLoading) MODEL.openDetail(resource);
    }

    private void openVisual(LanReaderSource.Visual source, MobileModel.CollectionListing listing) {
        MODEL.prepareVisual(source, listing, index -> {
            if (started && !isFinishing() && !isDestroyed()) ImageGalleryActivity.open(this, source, index);
        }, this::readerUnavailable);
    }

    private void readerUnavailable() {
        if (!isFinishing() && !isDestroyed()) {
            Toast.makeText(this, "暂时无法打开资源，请检查连接后重试。", Toast.LENGTH_SHORT).show();
        }
    }

    private void renderCollectionFilters(MobileModel.CollectionListing listing) {
        Map<String, String> filters = new LinkedHashMap<>();
        boolean root = listing.currentId().isEmpty();
        if (MODEL.session != null && MODEL.session.visualReaderEnabled) {
            if (root && !listing.creators.isEmpty()) {
                filters.put("", "全部创作者");
                for (String creator : listing.creators) filters.put(creator, creator);
            } else if ("group".equals(listing.currentKind())) {
                filters.put("", "全部");
                filters.put("images", "图片");
                filters.put("gif", "GIF");
                filters.put("video", "视频");
            }
        }
        collectionBrowser.renderFilters(filters, root ? listing.creator : listing.media,
                listing.loading || listing.readerLoading);
    }

    private CollectionBrowserView.PageData collectionViewPage(
            MobileModel.CollectionListing listing) {
        LanClient.CollectionPage page = listing.page;
        if (mappedCollectionListing == listing && mappedCollectionSource == page
                && mappedFolderCapability == MODEL.folderBrowseEnabled
                && mappedGroupCapability == MODEL.mediaGroupsEnabled && mappedCollectionPage != null) {
            return mappedCollectionPage;
        }
        List<CollectionBrowserView.Entry> items = new ArrayList<>();
        if (page != null) {
            for (LanClient.CollectionItem item : page.items) {
                if ("folder".equals(item.kind) && !MODEL.folderBrowseEnabled) continue;
                if ("group".equals(item.kind) && !MODEL.mediaGroupsEnabled) continue;
                LanClient.CollectionCounts sourceCounts = item.counts;
                CollectionBrowserView.Counts counts = sourceCounts == null
                        ? new CollectionBrowserView.Counts(null, null, null)
                        : new CollectionBrowserView.Counts(sourceCounts.folders, sourceCounts.resources,
                                sourceCounts.members, sourceCounts.roles,
                                sourceCounts.still, sourceCounts.gif, sourceCounts.video);
                items.add(new CollectionBrowserView.Entry(item.kind, item.title, item.pageId,
                        item.collectionId, item.coverId, counts, item.resource, item.role,
                        item.status, item.type, item.sortOrder, item.creatorName, item.readerKind));
            }
        }
        LanClient.CollectionCounts sourceCounts = page == null ? null : page.counts;
        CollectionBrowserView.Counts counts = sourceCounts == null
                ? new CollectionBrowserView.Counts(null, null, null)
                : new CollectionBrowserView.Counts(sourceCounts.folders, sourceCounts.resources,
                        sourceCounts.members, sourceCounts.roles,
                                sourceCounts.still, sourceCounts.gif, sourceCounts.video);
        CollectionBrowserView.PageData result = new CollectionBrowserView.PageData(
                page == null || page.title.isEmpty() ? listing.title() : page.title,
                page == null ? listing.currentKind() : page.kind,
                page == null ? listing.currentId() : page.collectionId,
                page == null ? "" : page.parentId,
                counts,
                page == null ? 0 : page.total,
                page == null ? listing.requestedPage() : page.number,
                page == null ? 1 : page.pageSize,
                listing.breadcrumbTitles(), items);
        mappedCollectionListing = listing;
        mappedCollectionSource = page;
        mappedFolderCapability = MODEL.folderBrowseEnabled;
        mappedGroupCapability = MODEL.mediaGroupsEnabled;
        mappedCollectionPage = result;
        return result;
    }

    private Button toolbarAction(Icon icon, String label, View.OnClickListener onClick) {
        Button action = ui.button("", false, onClick);
        action.setContentDescription(label);
        action.setTooltipText(label);
        action.setGravity(Gravity.CENTER);
        action.setPaddingRelative(ui.dp(14), 0, ui.dp(14), 0);
        action.setBackground(ui.actionBackground(Color.TRANSPARENT, Color.TRANSPARENT, colors.primary, 12));
        ui.leadingIcon(action, icon, 20, 0);
        toolbar.addView(action, new LinearLayout.LayoutParams(ui.dp(48), WRAP));
        return action;
    }

    private void focusSearch(boolean showKeyboard) {
        EditText field = search;
        if (field == null) return;
        field.post(() -> {
            if (field != search || !field.isEnabled() || !field.requestFocus()) return;
            field.setSelection(field.length());
            if (showKeyboard) {
                InputMethodManager keyboard = getSystemService(InputMethodManager.class);
                keyboard.showSoftInput(field, InputMethodManager.SHOW_IMPLICIT);
            }
        });
    }

    private void submitSearch(int selected) {
        if (search == null || MODEL.search.loading) return;
        hideKeyboard();
        resetScroll();
        MODEL.search(search.getText().toString(), selected);
    }

    private final class ResultsView {
        private final MobileModel.Listing listing;
        private final TextView summary;
        private final LinearLayout feedback;
        private final ProgressBar progress;
        private final TextView feedbackText;
        private final View emptyArt;
        private final Button retry;
        private final LinearLayout group;
        private final LinearLayout pager;
        private final Button previous;
        private final Button next;
        private final TextView pageIndicator;
        private final int columns = shortFeed ? 1 : feedColumns();
        private final int maxCoverHeight = shortFeed ? 48 : columns > 2 ? 200 : 92;
        private final List<View> resourceRows = new ArrayList<>();
        private final List<ResourceViews.Cover> previews = new ArrayList<>();
        private final Rect visibleBounds = new Rect();
        private LanClient.Page paintedPage;
        private final Button searchRefresh;
        private ScrollPosition refreshScroll;
        private boolean paintedRefreshStatus;
        private boolean paintedFailure;

        ResultsView(MobileModel.Listing listing) {
            this.listing = listing;
            summary = ui.liveText();
            summary.setTextSize(13);
            summary.setPaddingRelative(ui.dp(3), 0, ui.dp(3), ui.dp(8));
            if (listing == MODEL.search) {
                LinearLayout summaryRow = ui.row();
                summaryRow.setGravity(Gravity.CENTER_VERTICAL);
                summaryRow.addView(summary, new LinearLayout.LayoutParams(0, WRAP, 1));
                searchRefresh = ui.button("刷新结果", false, view -> MODEL.reload(listing));
                summaryRow.addView(searchRefresh, new LinearLayout.LayoutParams(WRAP, WRAP));
                ui.add(content, summaryRow, 0);
                LinearLayout.LayoutParams summaryParams = (LinearLayout.LayoutParams) summaryRow.getLayoutParams();
                summaryParams.bottomMargin = ui.dp(8);
            } else {
                searchRefresh = null;
                ui.add(content, summary, 0);
            }

            feedback = ui.card(16);
            LinearLayout feedbackRow = ui.row();
            progress = new ProgressBar(MainActivity.this, null, android.R.attr.progressBarStyleSmall);
            progress.setIndeterminateTintList(ColorStateList.valueOf(colors.accentText));
            progress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            feedbackRow.addView(progress, new LinearLayout.LayoutParams(ui.dp(20), ui.dp(20)));
            feedbackText = ui.liveText();
            feedbackRow.addView(feedbackText, new LinearLayout.LayoutParams(0, WRAP, 1));
            emptyArt = listing == MODEL.favorites || listing == MODEL.search
                    ? ThemeArtView.vignette(ui, renderedTheme, dark) : null;
            if (emptyArt != null) {
                emptyArt.setVisibility(View.GONE);
                LinearLayout.LayoutParams artParams = new LinearLayout.LayoutParams(ui.dp(60), ui.dp(60));
                artParams.setMarginStart(ui.dp(12));
                feedbackRow.addView(emptyArt, artParams);
            }
            ui.add(feedback, feedbackRow, 0);
            retry = ui.button("重试", false, view -> MODEL.reload(listing));
            LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(WRAP, WRAP);
            retryParams.topMargin = ui.dp(12);
            feedback.addView(retry, retryParams);
            ui.add(content, feedback, 0);

            group = ui.column();
            ui.add(content, group, 0);

            pager = ui.row();
            previous = ui.button("上一页", false, view -> changePage(-1));
            pager.addView(previous, new LinearLayout.LayoutParams(WRAP, WRAP));
            pageIndicator = ui.liveText();
            pageIndicator.setTextSize(13);
            pageIndicator.setGravity(Gravity.CENTER);
            pager.addView(pageIndicator, new LinearLayout.LayoutParams(0, WRAP, 1));
            next = ui.button("下一页", false, view -> changePage(1));
            pager.addView(next, new LinearLayout.LayoutParams(WRAP, WRAP));
            ui.add(content, pager, 12);
        }

        private void changePage(int offset) {
            if (listing.page == null || listing.loading) return;
            resetScroll();
            MODEL.goTo(listing, listing.page.number + offset);
        }

        void render() {
            LanClient.Page page = listing.page;
            boolean failed = !listing.error.isEmpty();
            boolean library = listing == MODEL.library;
            boolean refreshStatus = page != null && (listing.loading || failed);
            if (page == null) {
                refreshScroll = null;
            } else if (!scrollRestorePending && paintedPage != null && paintedPage.number == page.number
                    && (paintedRefreshStatus != refreshStatus || (refreshStatus && paintedFailure != failed))) {
                int y = scroll.getScrollY();
                if (y >= group.getTop() && y > 0 && refreshScroll == null) refreshScroll = captureScroll(y);
            }
            paintedRefreshStatus = refreshStatus;
            paintedFailure = failed;

            String summaryText = "";
            String message = "";
            if (page == null) {
                if (listing == MODEL.search) message = "输入名称或选择类型，查找电脑上的资源。";
            } else {
                boolean favorites = listing == MODEL.favorites;
                if (page.total == 0) {
                    if (favorites) message = "还没有收藏\n点按详情页星标收藏。";
                    else if (library && listing.typeIndex == 0) message = "资源库暂无资源。";
                    else if (listing == MODEL.search) message = "没有匹配的资源\n换关键词或类型再试。";
                    else message = "没有匹配的资源。";
                } else if (!library) {
                    summaryText = page.total + (favorites ? " 项收藏" : " 项结果");
                }
            }
            if (listing.loading || failed) message = listing.feedbackMessage();
            if (searchRefresh != null) {
                searchRefresh.setVisibility(page == null ? View.GONE : View.VISIBLE);
                searchRefresh.setEnabled(!listing.loading && !MODEL.disconnecting);
            }
            ui.setStatus(summary, summaryText);
            ui.setStatus(feedbackText, message);
            if (emptyArt != null) {
                boolean genuinelyEmpty = page != null && page.total == 0 && !listing.loading && !failed;
                emptyArt.setVisibility(genuinelyEmpty ? View.VISIBLE : View.GONE);
            }
            feedbackText.setTextColor(failed ? colors.error : colors.muted);
            feedbackText.setPaddingRelative(listing.loading ? ui.dp(10) : 0, 0, 0, 0);
            feedback.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE);
            progress.setVisibility(listing.loading ? View.VISIBLE : View.GONE);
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
                previous.setEnabled(!listing.loading && !MODEL.disconnecting && page.number > 1);
                next.setEnabled(!listing.loading && !MODEL.disconnecting && page.number < page.pageCount);
                ui.setStatus(pageIndicator, page.number + " / " + page.pageCount + " 页");
            }
        }

        private void addResources(List<LanClient.Resource> items) {
            for (int index = 0; index < items.size(); index += columns) {
                EqualHeightTileRow row = new EqualHeightTileRow(ui, columns, GRID_GAP_DP);
                for (int column = 0; column < columns && index + column < items.size(); column++) {
                    row.addTile(resourceCard(items.get(index + column)));
                }
                ui.add(group, row, index == 0 ? 0 : GRID_GAP_DP);
                resourceRows.add(row);
            }
        }

        private View resourceCard(LanClient.Resource resource) {
            ResourceViews.Card card = new ResourceViews.Card(ui, resource, maxCoverHeight, shortFeed, () -> {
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

        void restoreRefreshScroll() {
            if (refreshScroll == null) return;
            int y = resolveScroll(refreshScroll);
            scroll.scrollTo(0, y == 0 ? refreshScroll.y : y);
            refreshScroll = null;
            rememberScroll();
        }

        void renderPreviews() {
            if (previews.isEmpty()) return;
            ResourceViews.loadVisible(MODEL.covers, previews, visibleBounds);
        }
    }

    private LinearLayout emptyCard() {
        LinearLayout panel = ui.card(16);
        LinearLayout top = ui.row();
        LinearLayout details = new LinearLayout(this);
        details.setOrientation(LinearLayout.VERTICAL);
        top.addView(details, new LinearLayout.LayoutParams(0, WRAP, 1));
        TextView headline = ui.text("尚未连接电脑", 16, colors.ink);
        headline.setTypeface(MEDIUM);
        ui.add(details, headline, 0);
        ui.add(details, ui.text("连接电脑以浏览资源。", 14, colors.muted), 3);
        LinearLayout.LayoutParams artParams = new LinearLayout.LayoutParams(ui.dp(60), ui.dp(60));
        artParams.setMarginStart(ui.dp(12));
        top.addView(ThemeArtView.vignette(ui, renderedTheme, dark), artParams);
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
