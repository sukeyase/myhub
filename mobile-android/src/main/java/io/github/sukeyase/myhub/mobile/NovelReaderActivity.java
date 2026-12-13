package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.Layout;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.Collections;
import java.util.List;
import java.util.concurrent.Future;

public final class NovelReaderActivity extends ReaderActivity {
    private static final int MATCH = -1;
    private static final int WRAP = -2;
    private static final String[] THEME_NAMES = {"纸白", "亚麻", "竹青", "夜读"};
    private static final int[] BACKGROUNDS = {0xfffaf3e6, 0xffe9ddc8, 0xffe6ecdc, 0xff161b1d};
    private static final int[] FOREGROUNDS = {0xff342921, 0xff382d24, 0xff26372b, 0xffe9e5da};
    private ReaderSession.Novel source;
    private ReaderSession.Chapter chapter;
    private SharedPreferences progress;
    private String key;
    private int theme;
    private MobilePalette paper;
    private int size = 18;
    private int offset;
    private float restoreFraction;
    private int restoreCharacter = -1;
    private int anchorCharacter = -1;
    private float anchorFraction;
    private boolean restoreOnLayout;
    private int failedOffset;
    private float failedFraction;
    private int failedCharacter;
    private int generation;
    private Future<?> pending;
    private boolean busy;
    private FrameLayout root;
    private LinearLayout content;
    private FrameLayout drawerOverlay;
    private LinearLayout drawer;
    private LinearLayout drawerEntries;
    private TextView drawerHeading;
    private View drawerClose;
    private ScrollView scroll;
    private TextView title;
    private TextView body;
    private TextView status;
    private TextView chapterProgress;
    private Button retry;
    private View back;
    private View catalog;
    private View prev;
    private View next;
    private View themeButton;
    private Button smaller;
    private Button larger;

    static void open(Activity owner, ReaderSession.Novel source) {
        ReaderSession.open(owner, NovelReaderActivity.class, source, 0);
    }

    @Override protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        if (!valid() || !(launch.source instanceof ReaderSession.Novel)) {
            finish();
            return;
        }
        source = (ReaderSession.Novel) launch.source;
        key = source.progressKey();
        updatePaper(getResources().getConfiguration());
        controls = new MobileUi(this, paper);
        progress = getSharedPreferences("novel_reader_progress", MODE_PRIVATE);
        if (!TextUtils.isEmpty(key)) {
            theme = Math.max(0, Math.min(THEME_NAMES.length - 1, progress.getInt(key + "/paper", 0)));
            size = Math.max(15, Math.min(24, progress.getInt(key + "/size", size)));
            restoreCharacter = progress.getInt(key + "/character", -1);
            offset = Math.max(0, progress.getInt(key + "/offset", 0));
            restoreFraction = Math.max(0f, Math.min(1f, progress.getFloat(key + "/fraction", 0f)));
        }

        root = new FrameLayout(this);
        content = column();
        root.addView(content, new FrameLayout.LayoutParams(MATCH, MATCH));
        LinearLayout header = row();
        back = icon(IconView.Icon.BACK, "返回", view -> finish());
        header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        title = label(16);
        title.setMaxLines(1);
        title.setEllipsize(TextUtils.TruncateAt.END);
        header.addView(title, new LinearLayout.LayoutParams(0, WRAP, 1));
        chapterProgress = label(13);
        chapterProgress.setPadding(dp(6), 0, dp(6), 0);
        chapterProgress.setVisibility(View.GONE);
        header.addView(chapterProgress);
        catalog = icon(IconView.Icon.CATEGORIES, "目录", view -> openDrawer());
        header.addView(catalog, new LinearLayout.LayoutParams(dp(48), dp(48)));
        content.addView(header);

        scroll = new TextScroll();
        scroll.setFillViewport(true);
        body = label(size);
        body.setTypeface(Typeface.SERIF);
        body.setLineSpacing(dp(4), 1.2f);
        body.setPadding(dp(22), dp(18), dp(22), dp(24));
        scroll.addView(body, new ScrollView.LayoutParams(MATCH, WRAP));
        content.addView(scroll, new LinearLayout.LayoutParams(MATCH, 0, 1));

        status = label(13);
        status.setGravity(Gravity.CENTER);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setVisibility(View.GONE);
        LinearLayout feedback = row();
        feedback.addView(status, new LinearLayout.LayoutParams(0, WRAP, 1));
        retry = retry(view -> read(failedOffset, failedFraction, failedCharacter));
        feedback.addView(retry);
        content.addView(feedback);

        LinearLayout toolbar = row();
        toolbar.setBaselineAligned(false);
        prev = icon(IconView.Icon.BACK, "上一节", view -> advance(false, false));
        next = icon(IconView.Icon.NEXT, "下一节", view -> advance(true, false));
        smaller = button("A−", view -> changeSize(-1));
        larger = button("A+", view -> changeSize(1));
        smaller.setContentDescription("减小字号");
        larger.setContentDescription("增大字号");
        themeButton = icon(IconView.Icon.PALETTE, "阅读纸张", view -> {
            theme = (theme + 1) % THEME_NAMES.length;
            applyTheme();
            saveProgress();
            themeButton.announceForAccessibility(THEME_NAMES[theme]);
        });
        for (View control : new View[] {prev, smaller, themeButton, larger, next}) {
            toolbar.addView(control, new LinearLayout.LayoutParams(0, WRAP, 1));
        }
        content.addView(toolbar);
        applyTheme();
        setContentView(root);
        updateControls();
    }

    @Override protected void onStart() {
        super.onStart();
        if (active && source != null && chapter == null) read(offset, restoreFraction, restoreCharacter);
        else if (active) updateControls();
    }

    @Override protected void onStop() {
        saveProgress();
        generation++;
        if (pending != null) {
            pending.cancel(true);
            io.purge();
        }
        if (busy && chapter != null) {
            offset = chapter.offset;
            status.setText(chapter.text.isEmpty() ? "此处无正文" : "");
            status.setVisibility(chapter.text.isEmpty() ? View.VISIBLE : View.GONE);
        }
        if (busy && retry != null) retry.setVisibility(View.GONE);
        busy = false;
        super.onStop();
    }

    private void read(int requested, float fraction, int character) {
        if (!active || !valid() || busy) return;
        busy = true;
        final int request = ++generation;
        status.setText("正在加载");
        retry.setVisibility(View.GONE);
        updateControls();
        pending = io.submit(() -> {
            try {
                ReaderSession.Chapter result = source.chapter(requested);
                runOnUiThread(() -> {
                    if (request != generation || !active || !valid()) return;
                    busy = false;
                    offset = result.offset;
                    chapter = result;
                    title.setText(source.title());
                    chapterProgress.setText(chapter.progress + "%");
                    chapterProgress.setContentDescription("阅读进度 " + chapter.progress + "%");
                    chapterProgress.setVisibility(View.VISIBLE);
                    status.setText(chapter.text.isEmpty() ? "此处无正文" : "");
                    status.setVisibility(chapter.text.isEmpty() ? View.VISIBLE : View.GONE);
                    scheduleRestore(character, fraction);
                    body.setText(chapter.text);
                    updateControls();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (request != generation || !active || !valid()) return;
                    busy = false;
                    status.setVisibility(View.VISIBLE);
                    status.setText(chapter == null ? "无法加载正文" : "无法加载这一节");
                    failedOffset = requested;
                    failedFraction = fraction;
                    failedCharacter = character;
                    retry.setVisibility(View.VISIBLE);
                    updateControls();
                });
            }
        });
    }

    private void advance(boolean forward, boolean atScrollEdge) {
        if (chapter == null || busy) return;
        Integer target = forward ? chapter.nextOffset : chapter.prevOffset;
        if (target != null && target != chapter.offset) read(target, !forward && atScrollEdge ? 1f : 0f, -1);
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        if (body != null) preservePosition();
        super.onConfigurationChanged(configuration);
        if (source == null) return;
        updatePaper(configuration);
        applyTheme();
        if (drawer != null) applyDrawerTheme();
    }

    private void updatePaper(Configuration configuration) {
        boolean dark = (configuration.uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        paper = MobilePalette.of(source.themePack(), source.darkAppearance() || dark);
    }

    private int background() {
        return theme == 0 ? paper.background : BACKGROUNDS[theme];
    }

    private int foreground() {
        return theme == 0 ? paper.ink : FOREGROUNDS[theme];
    }

    private void applyTheme() {
        content.setBackgroundColor(background());
        for (TextView text : new TextView[] {body, status, title, chapterProgress}) {
            text.setTextColor(foreground());
        }
        for (View icon : new View[] {back, catalog, prev, next, themeButton}) {
            styleControl(icon, background(), foreground(), false);
        }
        for (View action : new View[] {smaller, larger, retry}) {
            styleControl(action, background(), foreground(), true);
        }
        themeButton.setContentDescription("阅读纸张：" + THEME_NAMES[theme]);
    }

    private void changeSize(int delta) {
        preservePosition();
        size = Math.max(15, Math.min(24, size + delta));
        resizeText(body, size);
        updateControls();
    }

    private int visibleCharacter() {
        Layout layout = body.getLayout();
        if (layout == null || layout.getLineCount() == 0) return -1;
        return layout.getLineStart(layout.getLineForVertical(
                Math.max(0, scroll.getScrollY() - body.getTotalPaddingTop())));
    }

    private void preservePosition() {
        if (chapter != null && !restoreOnLayout) scheduleRestore(visibleCharacter(), scrollFraction());
    }

    private void scheduleRestore(int character, float fraction) {
        restoreOnLayout = true;
        anchorCharacter = character;
        anchorFraction = fraction;
        scroll.requestLayout();
    }

    private void updateControls() {
        prev.setEnabled(!busy && chapter != null && chapter.prevOffset != null
                && chapter.prevOffset != chapter.offset);
        next.setEnabled(!busy && chapter != null && chapter.nextOffset != null
                && chapter.nextOffset != chapter.offset);
        smaller.setEnabled(size > 15);
        larger.setEnabled(size < 24);
        if (chapter == null) title.setText(source.title());
        catalog.setEnabled(!busy && chapter != null);
        if (busy) status.setVisibility(View.VISIBLE);
    }

    private int scrollRange() {
        return Math.max(0, body.getHeight() - scroll.getHeight());
    }

    private float scrollFraction() {
        int range = scrollRange();
        return range == 0 ? 0f : (float) scroll.getScrollY() / range;
    }

    private void saveProgress() {
        if (source == null || TextUtils.isEmpty(key) || !source.isCurrent()) return;
        SharedPreferences.Editor edit = progress.edit().putInt(key + "/paper", theme)
                .putInt(key + "/size", size);
        if (chapter != null) {
            edit.putInt(key + "/offset", chapter.offset)
                    .putInt(key + "/character", restoreOnLayout ? anchorCharacter : visibleCharacter())
                    .putFloat(key + "/fraction", restoreOnLayout ? anchorFraction : scrollFraction());
        }
        edit.apply();
    }

    private void openDrawer() {
        if (drawerOverlay != null) return;
        List<ReaderSession.Bookmark> bookmarks = chapter == null || chapter.chapters == null
                ? Collections.emptyList() : chapter.chapters;
        drawerOverlay = new FrameLayout(this);
        drawerOverlay.setBackgroundColor(0x88000000);
        drawerOverlay.setOnClickListener(view -> closeDrawer());
        drawer = column();
        drawer.setClickable(true);
        LinearLayout drawerHeader = row();
        drawerClose = icon(IconView.Icon.BACK, "关闭目录", view -> closeDrawer());
        drawerHeader.addView(drawerClose, new LinearLayout.LayoutParams(dp(48), dp(48)));
        drawerHeading = label(16);
        drawerHeading.setText("章节目录");
        drawerHeader.addView(drawerHeading);
        drawer.addView(drawerHeader);
        ScrollView menu = new ScrollView(this);
        drawerEntries = column();
        if (bookmarks.isEmpty()) {
            TextView empty = label(15);
            empty.setText("没有检测到章节标题");
            empty.setPadding(dp(16), dp(12), dp(16), dp(12));
            drawerEntries.addView(empty);
        }
        ReaderSession.Bookmark current = null;
        for (ReaderSession.Bookmark bookmark : bookmarks) {
            if (bookmark.offset <= chapter.offset && (current == null || bookmark.offset > current.offset)) {
                current = bookmark;
            }
        }
        Button currentOption = null;
        for (ReaderSession.Bookmark bookmark : bookmarks) {
            Button option = button(bookmark.title, view -> {
                closeDrawer();
                read(bookmark.offset, 0, -1);
            });
            option.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            option.setMaxLines(2);
            option.setEllipsize(TextUtils.TruncateAt.END);
            option.setMinimumHeight(dp(48));
            option.setMinHeight(dp(48));
            boolean selected = bookmark == current;
            option.setSelected(selected);
            option.setContentDescription(selected ? "当前章节，" + bookmark.title : bookmark.title);
            if (selected) currentOption = option;
            LinearLayout.LayoutParams entry = new LinearLayout.LayoutParams(MATCH, WRAP);
            entry.setMargins(dp(10), dp(6), dp(10), 0);
            drawerEntries.addView(option, entry);
        }
        drawerEntries.setPadding(0, 0, 0, dp(10));
        menu.addView(drawerEntries);
        drawer.addView(menu, new LinearLayout.LayoutParams(MATCH, 0, 1));
        int width = Math.min(dp(320), Math.round(root.getWidth() * .85f));
        drawerOverlay.addView(drawer, new FrameLayout.LayoutParams(width, MATCH, Gravity.START));
        root.addView(drawerOverlay, new FrameLayout.LayoutParams(MATCH, MATCH));
        content.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        applyDrawerTheme();
        drawerClose.requestFocus();
        Button activeOption = currentOption;
        if (activeOption != null) {
            menu.post(() -> menu.scrollTo(0, activeOption.getTop()));
        }
    }

    private void applyDrawerTheme() {
        drawer.setBackgroundColor(background());
        drawerHeading.setTextColor(foreground());
        styleControl(drawerClose, background(), foreground(), false);
        for (int i = 0; i < drawerEntries.getChildCount(); i++) {
            TextView entry = (TextView) drawerEntries.getChildAt(i);
            if (entry instanceof Button) styleControl(entry, background(), foreground(), true);
            else entry.setTextColor(foreground());
        }
    }

    private void closeDrawer() {
        if (drawerOverlay == null) return;
        root.removeView(drawerOverlay);
        drawerOverlay = null;
        drawer = null;
        drawerEntries = null;
        drawerHeading = null;
        drawerClose = null;
        content.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (drawerOverlay != null) closeDrawer();
        else super.onBackPressed();
    }

    private final class TextScroll extends ScrollView {
        private float downX;
        private float downY;
        private boolean atTop;
        private boolean atBottom;
        private boolean multitouch;

        TextScroll() {
            super(NovelReaderActivity.this);
            setClickable(true);
        }

        @Override public boolean dispatchTouchEvent(MotionEvent event) {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                downX = event.getX();
                downY = event.getY();
                atTop = !canScrollVertically(-1);
                atBottom = !canScrollVertically(1);
                multitouch = false;
            } else if (action == MotionEvent.ACTION_POINTER_DOWN) {
                multitouch = true;
            }
            boolean handled = super.dispatchTouchEvent(event);
            if (action == MotionEvent.ACTION_UP && !multitouch) {
                float dx = event.getX() - downX;
                float dy = event.getY() - downY;
                if (Math.abs(dx) > dp(52) && Math.abs(dx) > Math.abs(dy)) {
                    advance(dx < 0, false);
                } else if (Math.abs(dy) > dp(56)) {
                    if (dy < 0 && atBottom) advance(true, true);
                    else if (dy > 0 && atTop) advance(false, true);
                }
            }
            return handled;
        }

        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            if (getWidth() > 0 && MeasureSpec.getSize(widthSpec) != getWidth()) preservePosition();
            super.onMeasure(widthSpec, heightSpec);
        }

        @Override protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
            super.onLayout(changed, left, top, right, bottom);
            Layout layout = body.getLayout();
            if (!restoreOnLayout || layout == null) return;
            int y = Math.round(scrollRange() * anchorFraction);
            if (anchorCharacter >= 0 && anchorCharacter <= body.length()) {
                int line = layout.getLineForOffset(anchorCharacter);
                y = line == 0 ? 0 : body.getTotalPaddingTop() + layout.getLineTop(line);
            }
            restoreOnLayout = false;
            scrollTo(0, y);
            saveProgress();
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            super.onSizeChanged(width, height, oldWidth, oldHeight);
            if (drawerOverlay != null) {
                FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) drawer.getLayoutParams();
                params.width = Math.min(dp(320), Math.round(width * .85f));
                drawer.setLayoutParams(params);
            }
        }
    }
}





