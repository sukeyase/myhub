package io.github.sukeyase.myhub.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONException;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.Executors;

final class MobileModel {
    static final int QUERY_LIMIT = 120;
    static final String[] TYPES = {
            "", "games", "software", "manga", "singleImage", "video", "videoFolder",
            "novel", "website", "audio", "audioFolder", "other"
    };
    static final String[] TYPE_LABELS = {
            "全部类型", "游戏", "软件", "漫画", "图片", "视频", "视频文件夹",
            "小说", "网站", "音频", "音频文件夹", "其他"
    };
    private static final String NETWORK_ERROR =
            "无法连接电脑，请检查 Wi-Fi、电脑地址和手机连接开关。";
    private static final String RESPONSE_ERROR =
            "电脑返回了无法读取的内容，请确认电脑端 myhub 已更新。";
    private static final String DEFAULT_THEME_PACK = "b";
    private static final String FOLLOW_DESKTOP = "follow";
    private static final String THEME_PREFERENCE = "theme";
    private static final String PLAYBACK_MODE_PREFERENCE = "playbackMode";
    static final String PLAYBACK_MODE_LOCAL = "local";
    static final String PLAYBACK_MODE_SYNC = "sync";
    private static final int MAX_RECENT_ITEMS = 6;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService visualReaders = Executors.newSingleThreadExecutor();
    private final ExecutorService recommendations = Executors.newSingleThreadExecutor();
    private final LanClient.RecentHandleQueue recentHandleQueue = new LanClient.RecentHandleQueue();
    private final Set<PlaybackSyncController> playbackControllers = new HashSet<>();
    final CoverLoader covers = new CoverLoader();
    MobileAudioController audio;
    private Runnable observer;

    String addressDraft = "";
    String pairMessage = "";
    boolean pairMessageIsError;
    boolean pairing;
    boolean disconnecting;
    boolean connectionUnavailable;
    volatile LanClient.Session session;
    VideoPlayerActivity.VideoResource collectionVideo;
    String themePack = DEFAULT_THEME_PACK;
    String appearanceMode = FOLLOW_DESKTOP;
    private String desktopThemePack = DEFAULT_THEME_PACK;
    private boolean desktopThemeSupplied;
    private SharedPreferences appearance;
    private LocalPlaybackHistory localPlaybackHistory;
    String playbackMode = PLAYBACK_MODE_LOCAL;
    List<LanClient.PlaybackRecent> sharedPlaybackItems = Collections.emptyList();
    String playbackSyncError = "";
    boolean playbackHistoryLoading;
    private volatile long playbackModeRevision;
    private long playbackHistoryRequest;

    String queryDraft = "";
    final Listing library = new Listing();
    final Listing search = new Listing();
    final Listing favorites = new Listing();
    boolean favoritesEnabled;
    boolean tagFilterEnabled;
    private boolean similarEnabled;
    private long favoritesRevision;

    boolean homeEnabled;
    boolean homeLoading;
    String homeError = "";
    String homeRecommendationsStatus = "ready";
    List<LanClient.Resource> homeRecommendations = Collections.emptyList();
    List<LanClient.Category> homeCategories = Collections.emptyList();
    List<LanClient.Resource> recentItems = Collections.emptyList();
    boolean folderBrowseEnabled;
    boolean mediaGroupsEnabled;
    private boolean categoryFilterEnabled;

    ExplorePage explorePage;
    private final Deque<ExplorePage> exploreHistory = new ArrayDeque<>();
    LanClient.Resource detailResource;
    LanClient.Detail detail;
    boolean detailLoading;
    private boolean detailLoaded;
    String detailError = "";
    List<LanClient.Resource> detailSimilar = Collections.emptyList();
    boolean detailSimilarLoading;
    String detailSimilarError = "";
    Boolean detailFavorite;
    boolean favoriteSaving;
    String favoriteError = "";
    private long detailRequest;

    static final class ExplorePage {
        final LanClient.Resource resource;
        final Listing listing;
        final CollectionListing collections;
        int scrollY;

        ExplorePage(LanClient.Resource resource) {
            this.resource = resource;
            listing = null;
            collections = null;
        }

        ExplorePage(Listing listing) {
            resource = null;
            this.listing = listing;
            collections = null;
        }

        ExplorePage(CollectionListing collections) {
            resource = null;
            listing = null;
            this.collections = collections;
        }
    }

    static final class CollectionLocation {
        final String id;
        final String kind;
        final String title;

        CollectionLocation(String id, String kind, String title) {
            this.id = id == null ? "" : id;
            this.kind = kind == null ? "" : kind;
            this.title = title == null ? "" : title;
        }
    }

    static final class CollectionListing {
        LanClient.CollectionPage page;
        boolean loading;
        String error = "";
        String creator = "";
        String media = "";
        List<String> creators = Collections.emptyList();
        boolean readerLoading;
        final String category;
        final String categoryTitle;
        final List<CollectionLocation> trail;
        private int requestedPage = 1;

        CollectionListing(String category, String categoryTitle, List<CollectionLocation> trail) {
            this.category = category == null ? "" : category;
            this.categoryTitle = categoryTitle == null ? "" : categoryTitle;
            this.trail = Collections.unmodifiableList(new ArrayList<>(trail));
        }

        int requestedPage() {
            return requestedPage;
        }

        String currentId() {
            return trail.isEmpty() ? "" : trail.get(trail.size() - 1).id;
        }

        String currentKind() {
            return trail.isEmpty() ? "" : trail.get(trail.size() - 1).kind;
        }

        String title() {
            if (!trail.isEmpty()) return trail.get(trail.size() - 1).title;
            return categoryTitle.isEmpty() ? "文件夹与资源组" : categoryTitle;
        }

        List<String> breadcrumbTitles() {
            List<String> titles = new ArrayList<>();
            titles.add(categoryTitle.isEmpty() ? "文件夹与资源组" : categoryTitle);
            for (CollectionLocation location : trail) titles.add(location.title);
            return Collections.unmodifiableList(titles);
        }

        private void clearPage() {
            page = null;
            loading = false;
            error = "";
            requestedPage = 1;
        }
    }

    static final class Listing extends ListingRefreshState<LanClient.Page> {
        int typeIndex;
        private int requestedPage = 1;
        private String query = "";
        final String tag;
        final String title;
        final String category;

        Listing() {
            this("", "", "", 0);
        }

        private Listing(String title, String tag, String category, int typeIndex) {
            this.title = title;
            this.tag = tag;
            this.category = category;
            this.typeIndex = typeIndex;
        }

        private void clear() {
            clearResult();
            typeIndex = 0;
            requestedPage = 1;
            query = "";
        }
    }

    void initAppearance(Context context) {
        if (appearance != null) return;
        appearance = context.getApplicationContext().getSharedPreferences("appearance", Context.MODE_PRIVATE);
        String stored = appearance.getString(THEME_PREFERENCE, FOLLOW_DESKTOP);
        if (validAppearance(stored)) appearanceMode = stored;
        String savedPlaybackMode = appearance.getString(PLAYBACK_MODE_PREFERENCE, PLAYBACK_MODE_LOCAL);
        if (validPlaybackMode(savedPlaybackMode)) playbackMode = savedPlaybackMode;
        updateThemePack();
    }

    void initPlaybackHistory(Context context) {
        if (localPlaybackHistory == null) localPlaybackHistory = new LocalPlaybackHistory(context);
        if (audio == null) audio = new MobileAudioController(context, this);
    }

    void playAudio(BottomNavigation.Tab tab) {
        if (session == null || audio == null || detailResource == null || detail == null
                || !"audio".equals(detail.mediaKind)) return;
        List<LanClient.Resource> context = new ArrayList<>();
        ExplorePage previous = exploreHistory.peekFirst();
        if (previous != null && previous.collections != null && previous.collections.page != null) {
            for (LanClient.CollectionItem item : previous.collections.page.items) {
                if (item.resource != null) context.add(item.resource);
            }
        } else {
            Listing listing = previous != null ? previous.listing : null;
            if (listing == null && tab == BottomNavigation.Tab.SEARCH) listing = search;
            if (listing == null && tab == BottomNavigation.Tab.FAVORITES) listing = favorites;
            if (listing != null && listing.page != null) context = listing.page.items;
            else if (previous == null && tab == BottomNavigation.Tab.HOME) context = homeRecommendations;
        }
        audio.open(session, detailResource, detail, context);
    }

    void setPlaybackMode(String mode) {
        if (appearance == null || !validPlaybackMode(mode) || playbackMode.equals(mode)) return;
        if (audio != null) audio.close();
        playbackMode = mode;
        playbackModeRevision++;
        appearance.edit().putString(PLAYBACK_MODE_PREFERENCE, mode).apply();
        for (PlaybackSyncController controller : new ArrayList<>(playbackControllers)) {
            controller.cancelForModeChange();
        }
        playbackHistoryRequest++;
        playbackHistoryLoading = false;
        sharedPlaybackItems = Collections.emptyList();
        playbackSyncError = "";
        if (PLAYBACK_MODE_SYNC.equals(mode)) refreshSharedPlaybackHistory();
        changed();
    }

    private static boolean validPlaybackMode(String mode) {
        return PLAYBACK_MODE_LOCAL.equals(mode) || PLAYBACK_MODE_SYNC.equals(mode);
    }

    boolean isPlaybackSyncMode() {
        return PLAYBACK_MODE_SYNC.equals(playbackMode);
    }

    long playbackModeRevision() {
        return playbackModeRevision;
    }

    LocalPlaybackHistory.Record localPlayback(String libraryId, String playbackId) {
        return localPlaybackHistory == null ? null : localPlaybackHistory.find(libraryId, playbackId);
    }

    List<LocalPlaybackHistory.Record> localPlaybackItems() {
        if (localPlaybackHistory == null) return Collections.emptyList();
        return session == null ? localPlaybackHistory.all()
                : localPlaybackHistory.forLibrary(session.libraryId);
    }

    void rememberLocalPlayback(String libraryId, String playbackId, String title, String type,
                               long positionMs, long durationMs, boolean completed, boolean force) {
        if (!PLAYBACK_MODE_LOCAL.equals(playbackMode) || session == null
                || !session.libraryId.equals(libraryId) || localPlaybackHistory == null) return;
        if (localPlaybackHistory.remember(libraryId, playbackId, title, type, positionMs,
                durationMs, completed, System.currentTimeMillis(), force)) changed();
    }

    PlaybackSyncController createPlaybackSyncController(LanClient.Session requestedSession,
                                                         String resourceId) {
        return createPlaybackSyncController(requestedSession, resourceId, this::playbackModeRevision);
    }

    PlaybackSyncController createPlaybackSyncController(LanClient.Session requestedSession,
                                                         String resourceId,
                                                         java.util.function.LongSupplier currentRevision) {
        if (!isPlaybackSyncMode() || session != requestedSession || requestedSession == null
                || !requestedSession.playbackSyncEnabled || !LocalPlaybackHistory.validOpaqueId(resourceId)) {
            return null;
        }
        PlaybackSyncController controller = new PlaybackSyncController(requestedSession,
                resourceId, playbackModeRevision, currentRevision,
                closedController -> {
                    playbackControllers.remove(closedController);
                    if (audio != null) audio.syncClosed(closedController);
                    if (session == requestedSession && isPlaybackSyncMode()) refreshSharedPlaybackHistory();
                });
        playbackControllers.add(controller);
        return controller;
    }

    void openLocalPlayback(LocalPlaybackHistory.Record record) {
        LanClient.Session requestedSession = session;
        if (record == null) return;
        if (requestedSession == null) {
            playbackSyncError = "请先连接到保存此记录的电脑，再打开播放内容。";
            changed();
            return;
        }
        if (!requestedSession.playbackSyncEnabled || !requestedSession.libraryId.equals(record.libraryId)) {
            playbackSyncError = "当前电脑资料库与此本机记录不匹配。";
            changed();
            return;
        }
        playbackSyncError = "";
        changed();
        long request = ++playbackHistoryRequest;
        network.execute(() -> {
            try {
                LanClient.Resource resource = LanClient.resolvePlayback(requestedSession, record.playbackId);
                main.post(() -> {
                    if (session == requestedSession && request == playbackHistoryRequest
                            && requestedSession.libraryId.equals(record.libraryId)) openDetail(resource);
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (session != requestedSession || request != playbackHistoryRequest) return;
                    if (error.status == 401) {
                        expireSession();
                        return;
                    }
                    playbackSyncError = error.status == 404
                            ? "此播放记录对应的资源已不可用。" : "无法打开最近播放的资源，请重试。";
                    changed();
                });
            } catch (IOException | JSONException error) {
                main.post(() -> {
                    if (session != requestedSession || request != playbackHistoryRequest) return;
                    playbackSyncError = "无法打开最近播放的资源，请检查电脑连接后重试。";
                    changed();
                });
            }
        });
    }

    void refreshSharedPlaybackHistory() {
        LanClient.Session requestedSession = session;
        if (!isPlaybackSyncMode()) return;
        if (requestedSession == null) {
            sharedPlaybackItems = Collections.emptyList();
            playbackSyncError = "";
            playbackHistoryLoading = false;
            changed();
            return;
        }
        if (!requestedSession.playbackSyncEnabled) {
            sharedPlaybackItems = Collections.emptyList();
            playbackSyncError = "当前电脑端不支持跨设备播放进度，请更新电脑端 myhub。";
            playbackHistoryLoading = false;
            changed();
            return;
        }
        long request = ++playbackHistoryRequest;
        playbackSyncError = "";
        playbackHistoryLoading = true;
        changed();
        network.execute(() -> {
            LanClient.PlaybackHistory result = null;
            String errorText = "";
            boolean unauthorized = false;
            try {
                result = LanClient.playbackHistory(requestedSession);
            } catch (LanClient.ApiError error) {
                unauthorized = error.status == 401;
                errorText = "暂时无法读取电脑的播放记录。";
            } catch (IOException | JSONException error) {
                errorText = "暂时无法读取电脑的播放记录。";
            }
            LanClient.PlaybackHistory loaded = result;
            String loadedError = errorText;
            boolean sessionExpired = unauthorized;
            main.post(() -> {
                if (session != requestedSession || request != playbackHistoryRequest
                        || !isPlaybackSyncMode()) return;
                if (sessionExpired) {
                    expireSession();
                    return;
                }
                if (loaded != null && requestedSession.libraryId.equals(loaded.libraryId)) {
                    sharedPlaybackItems = loaded.items;
                    playbackSyncError = "";
                } else {
                    sharedPlaybackItems = Collections.emptyList();
                    playbackSyncError = loadedError.isEmpty()
                            ? "电脑资料库已更改，请重新配对后查看同步记录。" : loadedError;
                }
                playbackHistoryLoading = false;
                changed();
            });
        });
    }

    void setAppearanceMode(String mode) {
        if (appearance == null || !validAppearance(mode) || appearanceMode.equals(mode)) return;
        appearanceMode = mode;
        appearance.edit().putString(THEME_PREFERENCE, mode).apply();
        updateThemePack();
        changed();
    }

    private static boolean validAppearance(String mode) {
        return FOLLOW_DESKTOP.equals(mode) || "a".equals(mode) || "b".equals(mode) || "d".equals(mode);
    }

    private void updateThemePack() {
        themePack = FOLLOW_DESKTOP.equals(appearanceMode) ? desktopThemePack : appearanceMode;
    }

    private void applyDesktopTheme(String pack) {
        if (pack.isEmpty()) return;
        desktopThemePack = pack;
        desktopThemeSupplied = true;
        updateThemePack();
    }

    String suppliedDesktopTheme() {
        return session != null && !connectionUnavailable && desktopThemeSupplied ? desktopThemePack : "";
    }

    void attach(Runnable listener) {
        observer = listener;
        changed();
    }

    void detach(Runnable listener) {
        if (observer == listener) observer = null;
    }

    void pair(String rawAddress, String rawCode) {
        if (session != null || pairing || disconnecting) return;
        addressDraft = rawAddress;
        LanEndpoint endpoint = LanClient.normalizeAddress(rawAddress);
        if (endpoint == null) {
            pairFailure("请粘贴电脑端的完整 HTTPS 地址（含 SHA-256 指纹）。旧版电脑才使用 http:// 地址。");
            return;
        }

        String code = rawCode.trim();
        if (!code.matches("[0-9]{6}")) {
            pairFailure("请输入电脑端显示的 6 位数字配对码。");
            return;
        }

        pairing = true;
        pairMessage = "正在配对…";
        pairMessageIsError = false;
        changed();

        network.execute(() -> {
            try {
                LanClient.Session paired = LanClient.pair(endpoint, code);
                main.post(() -> {
                    pairing = false;
                    pairMessage = "";
                    session = paired;
                    recentHandleQueue.reset(paired);
                    covers.setSession(paired);
                    refreshSharedPlaybackHistory();
                    load(library, 1);
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> pairFailure(pairError(error)));
            } catch (IOException error) {
                String message = LanEndpoint.isSecureVerificationFailure(error)
                        ? "无法验证电脑身份。请同时更新两端，并从电脑重新复制完整 HTTPS 地址；不要删除指纹或改用 HTTP。"
                        : NETWORK_ERROR;
                main.post(() -> pairFailure(message));
            } catch (JSONException error) {
                main.post(() -> pairFailure(RESPONSE_ERROR));
            }
        });
    }

    private void pairFailure(String message) {
        pairing = false;
        pairMessage = message;
        pairMessageIsError = true;
        changed();
    }

    private static String pairError(LanClient.ApiError error) {
        switch (error.code) {
            case "FORBIDDEN":
                return "电脑拒绝了当前网络的请求，请确认两台设备处于同一局域网。";
            case "INVALID_CODE":
                return "配对码不正确，请核对后重试。";
            case "CODE_UNAVAILABLE":
                return "配对码已失效，请在电脑端重新生成。";
            case "RATE_LIMITED":
                return "尝试次数过多，请在电脑端重新生成配对码。";
            case "DEVICE_LIMIT":
                return "电脑端已达到连接上限，请先断开其他设备。";
            default:
                return "电脑拒绝了配对请求，请检查手机连接是否已开启。";
        }
    }

    void search(String text, int type) {
        if (session == null || search.loading) return;
        search.query = text.trim();
        search.typeIndex = type;
        load(search, 1);
    }

    void filterLibrary(int typeIndex) {
        if (session == null || library.loading || typeIndex < 0 || typeIndex >= TYPES.length
                || library.typeIndex == typeIndex) return;
        library.typeIndex = typeIndex;
        load(library, 1);
    }

    void showFavorites() {
        if (favoritesEnabled) goTo(favorites, favorites.requestedPage);
    }

    void goTo(Listing listing, int number) {
        if (session == null || listing.loading || number < 1) return;
        load(listing, number);
    }

    void reload(Listing listing) {
        if (session == null || disconnecting || listing.loading || (listing == favorites && !favoritesEnabled)) return;
        load(listing, listing.requestedPage, true);
    }

    private void load(Listing listing, int number) {
        load(listing, number, false);
    }

    private void load(Listing listing, int number, boolean manual) {
        if (session == null || disconnecting) return;
        LanClient.Session requestedSession = session;
        String requestedQuery = listing.query;
        String requestedType = TYPES[listing.typeIndex];
        boolean requestedFavorites = listing == favorites;
        long requestedRevision = favoritesRevision;
        ListingRefreshState.Key key = new ListingRefreshState.Key(requestedSession,
                requestedQuery, requestedType, number, requestedFavorites ? requestedRevision : 0);
        long token = listing.begin(key, manual);
        listing.requestedPage = number;
        changed();

        network.execute(() -> {
            try {
                LanClient.Page result =
                        LanClient.library(requestedSession, requestedQuery, requestedType, number,
                                requestedFavorites, listing.tag, listing.category);
                main.post(() -> {
                    if (!currentListingRequest(listing, requestedSession, token, requestedRevision)) return;
                    boolean loadHome = result.homeEnabled && !homeEnabled;
                    homeEnabled = result.homeEnabled;
                    categoryFilterEnabled = result.categoryFilterEnabled;
                    favoritesEnabled = result.favoritesEnabled;
                    tagFilterEnabled = result.tagFilterEnabled;
                    similarEnabled = result.similarEnabled;
                    folderBrowseEnabled = result.folderBrowseEnabled;
                    mediaGroupsEnabled = result.mediaGroupsEnabled;
                    if (!favoritesEnabled) {
                        favorites.clear();
                        if (requestedFavorites) {
                            changed();
                            return;
                        }
                    }
                    if (number > result.pageCount) {
                        load(listing, result.pageCount);
                        return;
                    }
                    connectionUnavailable = false;
                    applyDesktopTheme(result.themePack);
                    if (manual) covers.clearCache();
                    listing.succeed(key, result);
                    changed();
                    retryRecentSnapshot();
                    if (loadHome) refreshHomeData();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (session != requestedSession) return;
                    if (error.status == 401) {
                        expireSession();
                        return;
                    }
                    libraryFailure(listing, requestedSession, token, requestedRevision,
                            error.status == 429 ? "请求过于频繁，请稍后重试。"
                                    : "电脑未能读取资源库，请稍后重试。",
                            ListingRefreshState.isTemporaryStatus(error.status));
                });
            } catch (IOException error) {
                boolean temporary = !LanEndpoint.isSecureVerificationFailure(error);
                main.post(() -> libraryFailure(listing, requestedSession, token, requestedRevision,
                        NETWORK_ERROR, temporary));
            } catch (JSONException error) {
                main.post(() -> libraryFailure(listing, requestedSession, token, requestedRevision, RESPONSE_ERROR, false));
            }
        });
    }

    void refreshHome() {
        if (isPlaybackSyncMode()) refreshSharedPlaybackHistory();
        refreshHomeData();
    }

    private void refreshHomeData() {
        LanClient.Session requestedSession = session;
        if (requestedSession == null || homeLoading) return;
        if (!homeEnabled) {
            reload(library);
            return;
        }
        homeLoading = true;
        homeError = "";
        changed();
        recommendations.execute(() -> {
            try {
                LanClient.Home home = LanClient.home(requestedSession);
                main.post(() -> {
                    if (session != requestedSession) return;
                    homeLoading = false;
                    homeRecommendations = home.recommendations;
                    homeRecommendationsStatus = home.recommendationsStatus;
                    homeCategories = home.categories;
                    folderBrowseEnabled = home.folderBrowseEnabled;
                    mediaGroupsEnabled = home.mediaGroupsEnabled;
                    applyDesktopTheme(home.themePack);
                    changed();
                    retryRecentSnapshot();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (session != requestedSession) return;
                    if (error.status == 401) expireSession();
                    else homeFailed(requestedSession, "无法读取电脑端推荐和分类，请重试。");
                });
            } catch (IOException error) {
                main.post(() -> homeFailed(requestedSession, NETWORK_ERROR));
            } catch (JSONException error) {
                main.post(() -> homeFailed(requestedSession, RESPONSE_ERROR));
            }
        });
    }

    private void homeFailed(LanClient.Session requestedSession, String message) {
        if (session != requestedSession) return;
        homeLoading = false;
        homeError = message;
        changed();
    }

    private boolean currentListingRequest(Listing listing, LanClient.Session requestedSession,
                                          long token, long requestedRevision) {
        if (session != requestedSession || disconnecting || !listing.isCurrent(token)) return false;
        if (listing == favorites && requestedRevision != favoritesRevision) {
            load(listing, listing.requestedPage);
            return false;
        }
        return true;
    }

    private void libraryFailure(Listing listing, LanClient.Session requestedSession,
                                long token, long requestedRevision, String message, boolean temporary) {
        if (!currentListingRequest(listing, requestedSession, token, requestedRevision)) return;
        connectionUnavailable = true;
        listing.fail(message, temporary);
        changed();
    }

    void openDetail(LanClient.Resource resource) {
        if (session == null || resource == null) return;
        pushExplore(new ExplorePage(resource));
        requestDetail(resource);
    }

    void openTag(String tag) {
        if (session == null || !tagFilterEnabled || tag.trim().isEmpty()) return;
        openListing(new Listing("#" + tag, tag, "", 0));
    }

    void openType(int index) {
        if (session == null || index < 0 || index >= TYPES.length) return;
        openListing(new Listing(index == 0 ? "全部资源" : TYPE_LABELS[index], "", "", index));
    }

    void openCategory(LanClient.Category category) {
        if (session == null || !categoryFilterEnabled || category == null) return;
        openListing(new Listing(category.title, "", category.id, 0));
    }

    void openCollections(String category, String categoryTitle) {
        if (session == null || (!folderBrowseEnabled && !mediaGroupsEnabled)) return;
        CollectionListing listing = new CollectionListing(category, categoryTitle,
                Collections.emptyList());
        pushExplore(new ExplorePage(listing));
        clearDetail();
        loadCollections(listing, 1);
    }

    void openCollection(String kind, String title, String collectionId) {
        CollectionListing current = currentCollections();
        if (session == null || current == null || collectionId == null || collectionId.isEmpty()) return;
        if ("folder".equals(kind) && !folderBrowseEnabled) return;
        if ("group".equals(kind) && !mediaGroupsEnabled) return;
        if (!"folder".equals(kind) && !"group".equals(kind)) return;
        List<CollectionLocation> trail = new ArrayList<>(current.trail);
        trail.add(new CollectionLocation(collectionId, kind, title));
        CollectionListing next = new CollectionListing(current.category, current.categoryTitle, trail);
        pushExplore(new ExplorePage(next));
        clearDetail();
        loadCollections(next, 1);
    }

    void goToCollections(CollectionListing listing, int number) {
        if (listing == null || listing.loading || listing.readerLoading || number < 1) return;
        loadCollections(listing, number);
    }

    void filterCollections(CollectionListing listing, String value) {
        if (currentCollections() != listing || listing.loading || listing.readerLoading) return;
        if (listing.trail.isEmpty()) listing.creator = value;
        else listing.media = value;
        loadCollections(listing, 1);
    }

    void reloadCollections(CollectionListing listing) {
        if (listing == null) return;
        covers.clearCache();
        goToCollections(listing, listing.requestedPage());
    }

    void backToCollectionBreadcrumb(int index) {
        CollectionListing current = currentCollections();
        if (current == null) return;
        int targetDepth = Math.max(0, Math.min(index, current.trail.size()));
        int depth = current.trail.size();
        while (depth > targetDepth && !exploreHistory.isEmpty()) {
            explorePage = exploreHistory.pollFirst();
            depth = currentCollections() == null ? targetDepth : currentCollections().trail.size();
        }
        clearDetail();
        changed();
    }

    CollectionListing currentCollections() {
        return explorePage == null ? null : explorePage.collections;
    }

    private void loadCollections(CollectionListing listing, int number) {
        LanClient.Session requestedSession = session;
        if (requestedSession == null || listing.loading || number < 1) return;
        listing.page = null;
        listing.loading = true;
        listing.error = "";
        listing.requestedPage = number;
        changed();
        String creator = listing.creator;
        String media = listing.media;
        network.execute(() -> {
            try {
                LanClient.CollectionPage page = listing.trail.isEmpty()
                        ? LanClient.collections(requestedSession, listing.category, number, creator)
                        : LanClient.collection(requestedSession, listing.currentId(), number, media);
                main.post(() -> {
                    if (session != requestedSession) return;
                    int pageCount = page.total == 0 ? 1 : (page.total - 1) / page.pageSize + 1;
                    if (number > pageCount) {
                        listing.loading = false;
                        loadCollections(listing, pageCount);
                        return;
                    }
                    listing.loading = false;
                    listing.page = page;
                    if (listing.trail.isEmpty()) listing.creators = page.creators;
                    connectionUnavailable = false;
                    changed();
                    retryRecentSnapshot();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (session != requestedSession) return;
                    if (error.status == 401) {
                        expireSession();
                    } else {
                        collectionFailure(listing, error.status == 429
                                ? "请求过于频繁，请稍后重试。"
                                : error.status == 404
                                ? "此文件夹或资源组已不可用，请返回后刷新。"
                                : "电脑未能读取文件夹或资源组，请稍后重试。");
                    }
                });
            } catch (IOException error) {
                main.post(() -> collectionFailure(listing, NETWORK_ERROR));
            } catch (JSONException error) {
                main.post(() -> collectionFailure(listing, RESPONSE_ERROR));
            }
        });
    }

    void readerSessionExpired(LanClient.Session requestedSession) {
        main.post(() -> mediaSessionExpired(requestedSession));
    }

    private static final class VisualPreparation {
        final LanReaderSource.Visual source;
        final CollectionListing listing;
        final ExplorePage page;
        Future<?> work;

        VisualPreparation(LanReaderSource.Visual source, CollectionListing listing, ExplorePage page) {
            this.source = source;
            this.listing = listing;
            this.page = page;
        }
    }

    private VisualPreparation visualPreparation;

    void cancelVisualPreparation() {
        VisualPreparation pending = visualPreparation;
        if (pending == null) return;
        visualPreparation = null;
        pending.work.cancel(true);
        if (pending.listing != null) pending.listing.readerLoading = false;
    }

    void prepareVisual(LanReaderSource.Visual source, CollectionListing listing,
                       java.util.function.IntConsumer onReady, Runnable onFailure) {
        if (!source.isCurrent() || (listing != null && (currentCollections() != listing
                || listing.loading || (listing.readerLoading
                && (visualPreparation == null || visualPreparation.listing != listing))))) return;

        cancelVisualPreparation();
        VisualPreparation pending = new VisualPreparation(source, listing, explorePage);
        visualPreparation = pending;
        if (listing != null) {
            listing.readerLoading = true;
            listing.error = "";
        }
        pending.work = visualReaders.submit(() -> {
            int index;
            try {
                index = source.prepare();
            } catch (Exception error) {
                index = -1;
            }
            int result = index;
            main.post(() -> {
                if (visualPreparation != pending) return;
                visualPreparation = null;
                if (listing != null) listing.readerLoading = false;
                changed();
                if (!source.isCurrent() || explorePage != pending.page) return;
                if (result < 0) onFailure.run();
                else onReady.accept(result);
            });
        });
        changed();
    }

    void openCollectionVideo(CollectionListing listing, LanClient.Resource resource, Runnable onReady,
                             Runnable onFailure) {
        LanClient.Session requestedSession = session;
        if (requestedSession == null || listing.loading || listing.readerLoading) return;
        listing.readerLoading = true;
        changed();
        network.execute(() -> {
            LanClient.Detail result = null;
            try {
                result = LanClient.detail(requestedSession, resource.resourceId);
            } catch (LanClient.ApiError error) {
                if (error.status == 401) readerSessionExpired(requestedSession);
            } catch (IOException | JSONException ignored) {
                // Report the unavailable video on the main thread.
            }
            LanClient.Detail resolved = result;
            main.post(() -> {
                listing.readerLoading = false;
                if (session != requestedSession || currentCollections() != listing) return;
                changed();
                if (resolved == null || !"video".equals(resolved.mediaKind)) {
                    onFailure.run();
                    return;
                }
                collectionVideo = new VideoPlayerActivity.VideoResource(requestedSession, resource,
                        resolved, themePack);
                onReady.run();
            });
        });
    }

    private void collectionFailure(CollectionListing listing, String message) {
        if (session == null) return;
        listing.loading = false;
        listing.error = message;
        changed();
    }

    private void openListing(Listing listing) {
        pushExplore(new ExplorePage(listing));
        clearDetail();
        load(listing, 1);
    }

    private void pushExplore(ExplorePage page) {
        if (explorePage != null) exploreHistory.push(explorePage);
        explorePage = page;
    }

    void backFromExplore() {
        if (explorePage == null) return;
        explorePage = exploreHistory.pollFirst();
        if (explorePage != null && explorePage.resource != null) {
            requestDetail(explorePage.resource);
        } else {
            clearDetail();
            changed();
        }
    }

    private void requestDetail(LanClient.Resource resource) {
        clearDetail();
        LanClient.Session requestedSession = session;
        detailResource = resource;
        detail = LanClient.Detail.summary(resource);
        detailLoading = !resource.resourceId.isEmpty();
        changed();
        if (!detailLoading) return;
        loadDetail(requestedSession, resource, detailRequest, false);
    }

    private void loadDetail(LanClient.Session requestedSession, LanClient.Resource resource,
                            long request, boolean refresh) {
        network.execute(() -> {
            try {
                LanClient.Detail result = LanClient.detail(requestedSession, resource.resourceId);
                main.post(() -> {
                    if (!isCurrentDetail(requestedSession, request)) return;
                    detailLoading = false;
                    detail = result;
                    Boolean previousFavorite = detailFavorite;
                    detailFavorite = result.favorite;
                    boolean favoritesChanged = DetailRefreshPolicy.favoriteMembershipChanged(
                            previousFavorite, result.favorite,
                            Boolean.FALSE.equals(result.favorite) && cachedFavoriteContains(resource.resourceId));
                    connectionUnavailable = false;
                    if (!detailLoaded) {
                        rememberResource(resource);
                        acceptRecentSnapshot(requestedSession);
                    } else {
                        retryRecentSnapshot();
                    }
                    detailLoaded = true;
                    if (similarEnabled) loadSimilar(requestedSession, request, resource.resourceId);
                    if (favoritesChanged) invalidateFavorites();
                    else changed();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (error.status == 401 && session == requestedSession) {
                        expireSession();
                        return;
                    }
                    detailFailure(requestedSession, request, error.status == 404
                                    ? "资源详情暂不可用，请刷新资源列表。"
                                    : "暂时无法读取资源详情，请重试。",
                            refresh, ListingRefreshState.isTemporaryStatus(error.status));
                });
            } catch (IOException error) {
                main.post(() -> detailFailure(requestedSession, request, NETWORK_ERROR, refresh,
                        !LanEndpoint.isSecureVerificationFailure(error)));
            } catch (JSONException error) {
                main.post(() -> detailFailure(requestedSession, request, RESPONSE_ERROR, refresh, false));
            }
        });
    }

    private void rememberResource(LanClient.Resource resource) {
        List<LanClient.Resource> items = new ArrayList<>(MAX_RECENT_ITEMS);
        items.add(resource);
        for (LanClient.Resource previous : recentItems) {
            if (items.size() == MAX_RECENT_ITEMS) break;
            if (!previous.resourceId.equals(resource.resourceId)) items.add(previous);
        }
        recentItems = Collections.unmodifiableList(items);
    }

    private void acceptRecentSnapshot(LanClient.Session activeSession) {
        List<String> resourceIds = new ArrayList<>(recentItems.size());
        for (LanClient.Resource item : recentItems) resourceIds.add(item.resourceId);
        dispatchRecentSnapshot(recentHandleQueue.accept(activeSession, resourceIds));
    }

    private void retryRecentSnapshot() {
        dispatchRecentSnapshot(recentHandleQueue.retryOpportunity(session));
    }

    private void dispatchRecentSnapshot(LanClient.RecentHandleSnapshot snapshot) {
        if (snapshot == null) return;
        network.execute(() -> {
            LanClient.ApiError apiError = null;
            boolean succeeded = false;
            try {
                LanClient.acknowledgeRecent(snapshot);
                succeeded = true;
            } catch (LanClient.ApiError error) {
                apiError = error;
            } catch (IOException | JSONException ignored) {
                // Keep the latest snapshot for the next successful LAN request opportunity.
            }
            LanClient.ApiError resultError = apiError;
            boolean resultSucceeded = succeeded;
            main.post(() -> {
                if (session != snapshot.session) return;
                if (resultError != null && resultError.status == 401) {
                    expireSession();
                    return;
                }
                LanClient.RecentHandleSnapshot next = resultSucceeded
                        ? recentHandleQueue.completed(snapshot)
                        : recentHandleQueue.failed(snapshot);
                dispatchRecentSnapshot(next);
            });
        });
    }

    boolean canRefreshDetail() {
        return DetailRefreshPolicy.canStart(session, disconnecting, detailLoading, favoriteSaving)
                && detailResource != null && !detailResource.resourceId.isEmpty();
    }

    void retryDetail() {
        if (!canRefreshDetail()) return;
        detailLoading = true;
        detailError = "";
        detailSimilarLoading = false;
        LanClient.Session requestedSession = session;
        LanClient.Resource resource = detailResource;
        long request = ++detailRequest;
        changed();
        loadDetail(requestedSession, resource, request, true);
    }

    void retrySimilar() {
        if (!similarEnabled || detailResource == null || detailLoading || detailSimilarLoading) return;
        loadSimilar(session, detailRequest, detailResource.resourceId);
        changed();
    }

    private void loadSimilar(LanClient.Session requestedSession, long request, String resourceId) {
        detailSimilarLoading = true;
        detailSimilarError = "";
        recommendations.execute(() -> {
            try {
                List<LanClient.Resource> result = LanClient.similar(requestedSession, resourceId);
                main.post(() -> {
                    if (!isCurrentDetail(requestedSession, request)) return;
                    detailSimilar = result;
                    detailSimilarLoading = false;
                    changed();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (!isCurrentDetail(requestedSession, request)) return;
                    if (error.status == 401) expireSession();
                    else similarFailure(requestedSession, request);
                });
            } catch (IOException | JSONException error) {
                main.post(() -> similarFailure(requestedSession, request));
            }
        });
    }

    private void similarFailure(LanClient.Session requestedSession, long request) {
        if (!isCurrentDetail(requestedSession, request)) return;
        detailSimilarLoading = false;
        detailSimilarError = "暂时无法读取相似推荐。";
        changed();
    }

    void toggleFavorite() {
        if (session == null || detailResource == null || detailFavorite == null
                || favoriteSaving || detailLoading || disconnecting) return;
        LanClient.Session requestedSession = session;
        long request = detailRequest;
        String resourceId = detailResource.resourceId;
        boolean target = !detailFavorite;
        favoriteSaving = true;
        favoriteError = "";
        changed();

        network.execute(() -> {
            try {
                boolean saved = LanClient.setFavorite(requestedSession, resourceId, target);
                main.post(() -> {
                    if (session != requestedSession) return;
                    if (isCurrentDetail(requestedSession, request)) {
                        detailFavorite = saved;
                        favoriteSaving = false;
                    }
                    invalidateFavorites();
                });
            } catch (LanClient.ApiError error) {
                main.post(() -> {
                    if (session != requestedSession) return;
                    if (error.status == 401) expireSession();
                    else favoriteFailure(requestedSession, request, error.status == 404
                            ? "此资源现在无法收藏，请刷新列表。"
                            : "电脑未确认收藏状态，请重试。");
                });
            } catch (IOException | JSONException error) {
                main.post(() -> favoriteFailure(requestedSession, request,
                        "未能确认收藏状态，请检查连接后重试。"));
            }
        });
    }

    private boolean cachedFavoriteContains(String resourceId) {
        if (favorites.page == null) return false;
        for (LanClient.Resource resource : favorites.page.items) {
            if (resourceId.equals(resource.resourceId)) return true;
        }
        return false;
    }

    private void invalidateFavorites() {
        favoritesRevision++;
        boolean reloadFavorites = favorites.page != null && !favorites.loading;
        favorites.discardPage();
        if (reloadFavorites && favoritesEnabled) showFavorites();
        else changed();
    }

    private void favoriteFailure(LanClient.Session requestedSession, long request, String message) {
        if (!isCurrentDetail(requestedSession, request)) return;
        favoriteSaving = false;
        favoriteError = message;
        changed();
    }

    void mediaSessionExpired(LanClient.Session requestedSession) {
        if (session == requestedSession) expireSession();
    }

    void closeExplore() {
        if (explorePage == null) return;
        explorePage = null;
        exploreHistory.clear();
        clearDetail();
        changed();
    }

    private boolean isCurrentDetail(LanClient.Session requestedSession, long request) {
        return DetailRefreshPolicy.isCurrent(session, requestedSession, disconnecting, detailRequest, request);
    }

    private void detailFailure(LanClient.Session requestedSession, long request, String message,
                               boolean refresh, boolean temporary) {
        if (!isCurrentDetail(requestedSession, request)) return;
        detailLoading = false;
        if (DetailRefreshPolicy.keepPrevious(refresh, temporary)) {
            detailError = detail == null ? message : "刷新失败，仍显示上次详情。" + message;
        } else {
            detailError = message;
            if (refresh) {
                detail = null;
                detailSimilar = Collections.emptyList();
                detailSimilarError = "";
                clearFavorite();
            }
        }
        changed();
    }

    private void expireSession() {
        clearLibrary();
        pairMessage = "连接已过期或已被电脑断开，请重新配对。";
        pairMessageIsError = true;
        changed();
    }

    void disconnect() {
        LanClient.Session oldSession = session;
        if (oldSession == null || disconnecting) return;

        if (audio != null) audio.close();
        disconnecting = true;
        library.clearResult();
        search.clearResult();
        favorites.clearResult();
        if (explorePage != null && explorePage.listing != null) explorePage.listing.clearResult();
        for (ExplorePage page : exploreHistory) {
            if (page.listing != null) page.listing.clearResult();
        }
        pairMessage = "正在断开连接…";
        pairMessageIsError = false;
        changed();

        Runnable revoke = () -> {
            clearLibrary();
            changed();
            network.execute(() -> {
                boolean revoked;
                try {
                    LanClient.unpair(oldSession);
                    revoked = true;
                } catch (LanClient.ApiError error) {
                    revoked = error.status == 401;
                } catch (IOException | JSONException error) {
                    revoked = false;
                }
                String message = revoked ? "已断开连接。" : "手机已断开，请在电脑端检查连接设备。";
                main.post(() -> {
                    disconnecting = false;
                    pairMessage = message;
                    changed();
                });
            });
        };
        if (audio == null) revoke.run();
        else audio.afterFinal(revoke);
    }

    private void clearLibrary() {
        if (audio != null) audio.close();
        playbackModeRevision++;
        for (PlaybackSyncController controller : new ArrayList<>(playbackControllers)) {
            if (audio == null || !audio.isFinalizing(controller)) controller.cancelForModeChange();
        }
        playbackControllers.clear();
        playbackHistoryRequest++;
        recentHandleQueue.reset(null);
        session = null;
        collectionVideo = null;
        covers.setSession(null);
        connectionUnavailable = false;
        desktopThemePack = DEFAULT_THEME_PACK;
        desktopThemeSupplied = false;
        updateThemePack();
        library.clear();
        search.clear();
        favorites.clear();
        favoritesEnabled = false;
        tagFilterEnabled = false;
        similarEnabled = false;
        homeEnabled = false;
        homeLoading = false;
        homeError = "";
        homeRecommendationsStatus = "ready";
        homeRecommendations = Collections.emptyList();
        homeCategories = Collections.emptyList();
        recentItems = Collections.emptyList();
        sharedPlaybackItems = Collections.emptyList();
        playbackSyncError = "";
        playbackHistoryLoading = false;
        folderBrowseEnabled = false;
        mediaGroupsEnabled = false;
        categoryFilterEnabled = false;
        queryDraft = "";
        exploreHistory.clear();
        explorePage = null;
        clearDetail();
    }

    private void clearDetail() {
        cancelVisualPreparation();
        detailRequest++;
        detailResource = null;
        detail = null;
        detailLoaded = false;
        detailLoading = false;
        detailError = "";
        detailSimilar = Collections.emptyList();
        detailSimilarLoading = false;
        detailSimilarError = "";
        clearFavorite();
    }

    private void clearFavorite() {
        detailFavorite = null;
        favoriteSaving = false;
        favoriteError = "";
    }

    static String typeLabel(String type) {
        for (int index = 1; index < TYPES.length; index++) {
            if (TYPES[index].equals(type)) return TYPE_LABELS[index];
        }
        return "其他";
    }

    private void changed() {
        if (visualPreparation != null && (visualPreparation.page != explorePage
                || !visualPreparation.source.isCurrent())) cancelVisualPreparation();
        if (observer != null) observer.run();
    }
}
