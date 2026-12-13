package io.github.sukeyase.myhub.mobile;

import android.app.Activity;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.drawable.Animatable;
import android.graphics.drawable.AnimatedImageDrawable;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.Log;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

public final class ImageGalleryActivity extends ReaderActivity {
    private static final int MATCH = -1;
    private static final int WRAP = -2;
    private ReaderSession.Visual source;
    private final Map<Integer, Frame> frames = new HashMap<>();
    private int index;
    private int total;
    private int generation;
    private Future<?> pending;
    private ImageTrace pendingTrace;
    private ImageStage layoutOrigin;
    private final Runnable layoutLoad = () -> load(layoutOrigin);
    private boolean vertical;
    private boolean playing = true;
    private boolean resumed;
    private boolean overlays = true;
    private GalleryView surface;
    private LinearLayout top;
    private LinearLayout bottom;
    private TextView name;
    private TextView status;
    private TextView pageProgress;
    private View feedback;
    private Button retry;
    private View previous;
    private View next;
    private Button gif;
    private Button mode;
    private SeekBar seek;

    static void open(Activity owner, ReaderSession.Visual source, int index) {
        ReaderSession.open(owner, ImageGalleryActivity.class, source, index);
    }

    @Override protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        if (!valid() || !(launch.source instanceof ReaderSession.Visual)) {
            finish();
            return;
        }
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN);
        source = (ReaderSession.Visual) launch.source;
        index = launch.index;
        controls = new MobileUi(this, MobilePalette.of("", true));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        surface = new GalleryView();
        root.addView(surface, new FrameLayout.LayoutParams(MATCH, MATCH));

        LinearLayout messages = column();
        messages.setGravity(Gravity.CENTER);
        messages.setPadding(dp(16), dp(8), dp(16), dp(8));
        messages.setBackground(controls.shape(0xee272727, Color.TRANSPARENT, 14));
        feedback = messages;
        status = label(15);
        status.setGravity(Gravity.CENTER);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        messages.addView(status);
        retry = retry(view -> load(ImageStage.RETRY));
        styleControl(retry, 0xff272727, Color.WHITE, true);
        messages.addView(retry);
        feedback.setVisibility(View.GONE);
        root.addView(feedback, new FrameLayout.LayoutParams(WRAP, WRAP, Gravity.CENTER));

        top = row();
        top.setBaselineAligned(false);
        top.setBackgroundColor(0xe51a1a1a);
        View back = icon(IconView.Icon.BACK, "返回", view -> finish());
        styleControl(back, 0xff1a1a1a, Color.WHITE, false);
        top.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        name = label(15);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(name, new LinearLayout.LayoutParams(0, WRAP, 1));
        mode = button("连续", view -> {
            vertical = !vertical;
            mode.setText(vertical ? "横向" : "连续");
            surface.reset();
        });
        styleControl(mode, 0xff1a1a1a, Color.WHITE, true);
        top.addView(mode);
        root.addView(top, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP));

        bottom = row();
        bottom.setBackgroundColor(0xe51a1a1a);
        bottom.setBaselineAligned(false);
        previous = icon(IconView.Icon.BACK, "上一张", view -> move(index - 1));
        styleControl(previous, 0xff1a1a1a, Color.WHITE, false);
        bottom.addView(previous, new LinearLayout.LayoutParams(dp(48), dp(48)));
        seek = new SeekBar(this);
        seek.setContentDescription("图集进度");
        bottom.addView(seek, new LinearLayout.LayoutParams(0, dp(48), 1));
        pageProgress = label(13);
        pageProgress.setPadding(dp(4), 0, dp(4), 0);
        bottom.addView(pageProgress);
        next = icon(IconView.Icon.NEXT, "下一张", view -> move(index + 1));
        styleControl(next, 0xff1a1a1a, Color.WHITE, false);
        bottom.addView(next, new LinearLayout.LayoutParams(dp(48), dp(48)));
        gif = button("暂停", view -> {
            playing = !playing;
            updateAnimation();
        });
        styleControl(gif, 0xff1a1a1a, Color.WHITE, true);
        bottom.addView(gif);
        root.addView(bottom, new FrameLayout.LayoutParams(MATCH, WRAP, Gravity.BOTTOM));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar bar, int value, boolean fromUser) {
                if (fromUser) pageProgress.setText((value + 1) + " / " + total);
            }
            @Override public void onStartTrackingTouch(SeekBar bar) {}
            @Override public void onStopTrackingTouch(SeekBar bar) {
                move(bar.getProgress());
                updateChrome();
            }
        });
        seek.setOnKeyListener((view, key, event) -> {
            if (!seek.isEnabled() || event.getAction() != android.view.KeyEvent.ACTION_DOWN) return false;
            if (key == android.view.KeyEvent.KEYCODE_DPAD_LEFT) move(index - 1);
            else if (key == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) move(index + 1);
            else return false;
            return true;
        });
        setContentView(root);
        updateChrome();
    }

    @Override protected void onStart() {
        super.onStart();
        if (active && surface != null) scheduleLayoutLoad(ImageStage.START);
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (surface != null) updateAnimation();
    }

    @Override protected void onPause() {
        resumed = false;
        if (surface != null) updateAnimation();
        super.onPause();
    }

    @Override protected void onStop() {
        if (surface != null) surface.removeCallbacks(layoutLoad);
        invalidateRequests();
        for (Frame frame : frames.values()) detach(frame);
        frames.clear();
        super.onStop();
    }

    private void invalidateRequests() {
        generation++;
        if (pending != null) {
            if (pending.cancel(true) && pendingTrace != null) pendingTrace.event(ImageStage.CANCEL);
            io.purge();
        }
        pending = null;
        pendingTrace = null;
    }

    private void move(int target) {
        if (target < 0 || target >= total || target == index) return;
        index = target;
        surface.reset();
        load(ImageStage.MOVE);
    }

    private void scheduleLayoutLoad(ImageStage origin) {
        layoutOrigin = origin;
        surface.removeCallbacks(layoutLoad);
        surface.post(layoutLoad);
    }

    private void load(ImageStage origin) {
        if (!active || !valid() || surface.getWidth() == 0 || surface.getHeight() == 0) return;
        surface.removeCallbacks(layoutLoad);
        invalidateRequests();
        Iterator<Map.Entry<Integer, Frame>> entries = frames.entrySet().iterator();
        while (entries.hasNext()) {
            Map.Entry<Integer, Frame> entry = entries.next();
            if (Math.abs(entry.getKey() - index) > 1) {
                detach(entry.getValue());
                entries.remove();
            }
        }
        updateChrome();
        feedback.setVisibility(frames.containsKey(index) ? View.GONE : View.VISIBLE);
        retry.setVisibility(View.GONE);
        status.setText("正在加载");
        requestNext(generation, false, origin);
    }

    private void requestNext(int request, boolean skipPrevious, ImageStage origin) {
        int candidate = index;
        if (frames.containsKey(candidate)) {
            if (!skipPrevious && index > 0 && !frames.containsKey(index - 1)) candidate = index - 1;
            else if (index + 1 < total && !frames.containsKey(index + 1)) candidate = index + 1;
            else return;
        }
        final int target = candidate;
        final int width = surface.getWidth();
        final int height = surface.getHeight();
        final ImageTrace trace = ImageTrace.begin(origin);
        pendingTrace = trace;
        pending = io.submit(() -> {
            ImageStage failureStage = ImageStage.PAGE;
            try {
                if (trace != null) trace.event(ImageStage.PAGE);
                ReaderSession.Page page = source.page(target);
                int local = target - page.start;
                if (target >= page.total || local < 0 || local >= page.items.size()) {
                    throw new IllegalArgumentException("Page does not contain requested image");
                }
                ReaderSession.Item item = page.items.get(local);
                runOnUiThread(() -> {
                    if (request != generation || !active || !valid()) return;
                    if (target == index) {
                        total = page.total;
                        updateChrome();
                    }
                });
                if (cancelled(trace)) return;
                failureStage = ImageStage.FETCH;
                if (trace != null) trace.event(ImageStage.FETCH);
                byte[] bytes = trace == null ? source.image(item) : source.image(item, trace);
                if (cancelled(trace)) return;
                failureStage = ImageStage.DECODE;
                if (trace != null) trace.number(ImageStage.DECODE, bytes.length);
                boolean gifImage = ReaderGeometry.isGif(bytes);
                Drawable drawable = decode(getResources(), bytes, width, height, gifImage);
                Frame frame = new Frame(item, drawable, gifImage);
                runOnUiThread(() -> {
                    if (request != generation || !active || !valid()) {
                        if (trace != null) trace.event(ImageStage.DISCARD);
                        return;
                    }
                    frames.put(target, frame);
                    drawable.setCallback(surface);
                    if (target == index) feedback.setVisibility(View.GONE);
                    updateChrome();
                    if (trace != null) trace.event(ImageStage.COMMIT);
                    requestNext(request, skipPrevious, ImageStage.PREFETCH);
                });
            } catch (Exception error) {
                if (trace != null) trace.failure(failureStage, error);
                runOnUiThread(() -> {
                    if (request != generation || !active || !valid()) {
                        if (trace != null) trace.event(ImageStage.DISCARD);
                        return;
                    }
                    if (target == index) {
                        status.setText("无法加载图片");
                        retry.setVisibility(View.VISIBLE);
                        feedback.setVisibility(View.VISIBLE);
                        if (trace != null) trace.event(ImageStage.ERROR_SHOWN);
                    } else if (target == index - 1 && index + 1 < total && !frames.containsKey(index + 1)) {
                        // Continue with the other adjacent image when the preceding image is unavailable.
                        requestNext(request, true, ImageStage.PREFETCH);
                    }
                });
            }
        });
    }

    private static boolean cancelled(ImageTrace trace) {
        if (!Thread.currentThread().isInterrupted()) return false;
        if (trace != null) trace.event(ImageStage.INTERRUPTED);
        return true;
    }

    private enum ImageStage {
        START, RESIZE, RETRY, MOVE, PREFETCH, PAGE, FETCH, CONNECT, OPEN, PIN_VERIFIED,
        HEAD_FAILURE, HTTP, READ, STREAM_OPEN, BYTES, READ_BYTES_AFTER_FAILURE, HEAD_RETRY, BODY_RETRY,
        DECODE, CANCEL, INTERRUPTED, DISCARD, COMMIT, ERROR_SHOWN
    }

    private static final class ImageTrace implements ReaderSession.ImageProbe {
        private static final String TAG = "MyHubImageTrace";
        private static final AtomicInteger NEXT = new AtomicInteger();
        private final String id = Integer.toUnsignedString(NEXT.incrementAndGet(), 36);

        static ImageTrace begin(ImageStage origin) {
            if (!Log.isLoggable(TAG, Log.VERBOSE)) return null;
            ImageTrace trace = new ImageTrace();
            trace.event(origin);
            return trace;
        }

        void event(ImageStage stage) { Log.v(TAG, id + " " + stage.name()); }

        void number(ImageStage stage, int value) {
            Log.v(TAG, id + " " + stage.name() + " " + value);
        }

        void failure(ImageStage stage, Exception error) {
            String type;
            if (error instanceof java.net.SocketTimeoutException) type = "SocketTimeoutException";
            else if (error instanceof java.io.InterruptedIOException) type = "InterruptedIOException";
            else if (error instanceof java.net.ConnectException) type = "ConnectException";
            else if (error instanceof java.net.UnknownHostException) type = "UnknownHostException";
            else if (error instanceof javax.net.ssl.SSLHandshakeException) type = "SSLHandshakeException";
            else if (error instanceof javax.net.ssl.SSLPeerUnverifiedException) type = "SSLPeerUnverifiedException";
            else if (error instanceof javax.net.ssl.SSLException) type = "SSLException";
            else if (error instanceof java.io.IOException) type = "IOException";
            else if (error instanceof IllegalArgumentException) type = "IllegalArgumentException";
            else type = "OtherException";
            Log.v(TAG, id + " " + stage.name() + " " + type);
        }

        @Override public void connecting() { event(ImageStage.CONNECT); }
        @Override public void opened() { event(ImageStage.OPEN); }
        @Override public void pinVerified() { event(ImageStage.PIN_VERIFIED); }
        @Override public void responseFailed(java.io.IOException error) { failure(ImageStage.HEAD_FAILURE, error); }
        @Override public void response(int status) { number(ImageStage.HTTP, status); }
        @Override public void reading() { event(ImageStage.READ); }
        @Override public void streamOpened() { event(ImageStage.STREAM_OPEN); }
        @Override public void read(int count) { number(ImageStage.BYTES, count); }
        @Override public void readFailed(int count) { number(ImageStage.READ_BYTES_AFTER_FAILURE, count); }
        @Override public void retryingBody() { event(ImageStage.BODY_RETRY); }
        @Override public void retryingHead() { event(ImageStage.HEAD_RETRY); }
    }

    private static Drawable decode(Resources res, byte[] bytes, int width, int height,
                                   boolean gif) throws Exception {
        if (Build.VERSION.SDK_INT >= 28 && gif) return Api28.decode(bytes, width, height);
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new IllegalArgumentException();
        options.inSampleSize = ReaderGeometry.sampleSize(options.outWidth, options.outHeight,
                ReaderGeometry.decodeLimit(width, height));
        options.inJustDecodeBounds = false;
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null) throw new IllegalArgumentException();
        return new BitmapDrawable(res, bitmap);
    }

    private static final class Api28 {
        static Drawable decode(byte[] bytes, int width, int height) throws Exception {
            Drawable drawable = ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes)),
                    (decoder, info, source) -> {
                        int sourceWidth = info.getSize().getWidth();
                        int sourceHeight = info.getSize().getHeight();
                        float scale = Math.min(1f, (float) ReaderGeometry.decodeLimit(width, height)
                                / Math.max(sourceWidth, sourceHeight));
                        decoder.setTargetSize(Math.max(1, Math.round(sourceWidth * scale)),
                                Math.max(1, Math.round(sourceHeight * scale)));
                    });
            if (drawable instanceof AnimatedImageDrawable) {
                ((AnimatedImageDrawable) drawable).setRepeatCount(AnimatedImageDrawable.REPEAT_INFINITE);
            }
            return drawable;
        }
    }

    private void updateChrome() {
        Frame frame = frames.get(index);
        String title = frame == null || TextUtils.isEmpty(frame.item.name)
                ? source.title() : frame.item.name;
        name.setText(title);
        mode.setVisibility(total > 1 ? View.VISIBLE : View.GONE);
        mode.setEnabled(total > 1);
        int pagesVisibility = total == 1 ? View.GONE : View.VISIBLE;
        previous.setVisibility(pagesVisibility);
        next.setVisibility(pagesVisibility);
        seek.setVisibility(pagesVisibility);
        pageProgress.setVisibility(pagesVisibility);
        pageProgress.setText(total > 0 ? (index + 1) + " / " + total : "");
        previous.setEnabled(total > 1 && index > 0);
        next.setEnabled(total > 1 && index + 1 < total);
        seek.setEnabled(total > 1);
        seek.setMax(Math.max(0, total - 1));
        seek.setProgress(index);
        top.setVisibility(overlays ? View.VISIBLE : View.GONE);

        updateAnimation();
    }

    private void updateAnimation() {
        for (Map.Entry<Integer, Frame> entry : frames.entrySet()) {
            Drawable image = entry.getValue().drawable;
            if (!(image instanceof Animatable)) continue;
            Animatable animation = (Animatable) image;
            if (active && resumed && playing && entry.getKey() == index) {
                if (!animation.isRunning()) animation.start();
            } else animation.stop();
        }
        Frame current = frames.get(index);
        gif.setVisibility(current != null && current.drawable instanceof Animatable ? View.VISIBLE : View.GONE);
        gif.setText(playing ? "暂停" : "播放");
        bottom.setVisibility(overlays && (total != 1 || gif.getVisibility() == View.VISIBLE)
                ? View.VISIBLE : View.GONE);
        surface.invalidate();
    }

    private void detach(Frame frame) {
        if (frame.drawable instanceof Animatable) ((Animatable) frame.drawable).stop();
        surface.unscheduleDrawable(frame.drawable);
        frame.drawable.setCallback(null);
    }

    private static final class Frame {
        final ReaderSession.Item item;
        final Drawable drawable;
        final boolean gif;
        Frame(ReaderSession.Item item, Drawable drawable, boolean gif) {
            this.item = item;
            this.drawable = drawable;
            this.gif = gif;
        }
    }

    private final class GalleryView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final ScaleGestureDetector scaleDetector;
        private final GestureDetector gestures;
        private float zoom = 1f;
        private float panX;
        private float panY;
        private float shift;
        private float verticalOffset;
        private boolean pinched;

        GalleryView() {
            super(ImageGalleryActivity.this);
            setFocusable(true);
            setClickable(true);
            setContentDescription("图片阅读区");
            scaleDetector = new ScaleGestureDetector(getContext(),
                    new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                        @Override public boolean onScale(ScaleGestureDetector detector) {
                            pinched = true;
                            shift = 0;
                            zoomTo(zoom * detector.getScaleFactor(), detector.getFocusX(), detector.getFocusY());
                            return true;
                        }
                    });
            scaleDetector.setQuickScaleEnabled(false);
            gestures = new GestureDetector(getContext(), new GestureDetector.SimpleOnGestureListener() {
                @Override public boolean onDown(MotionEvent event) { return true; }
                @Override public boolean onSingleTapConfirmed(MotionEvent event) { return performClick(); }
                @Override public boolean onDoubleTap(MotionEvent event) {
                    zoomTo(zoom > 1f ? 1f : 2.5f, event.getX(), event.getY());
                    return true;
                }
                @Override public boolean onScroll(MotionEvent first, MotionEvent last, float dx, float dy) {
                    if (pinched || last.getPointerCount() > 1) return true;
                    if (zoom > 1f) {
                        panX -= dx;
                        panY -= dy;
                        clampPan();
                    } else if (vertical) {
                        scrollVertical(dy);
                    } else {
                        shift = last.getX() - first.getX();
                    }
                    invalidate();
                    return true;
                }
            });
        }

        @Override public boolean performClick() {
            super.performClick();
            overlays = !overlays;
            updateChrome();
            return true;
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) pinched = false;
            scaleDetector.onTouchEvent(event);
            gestures.onTouchEvent(event);
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                if (!vertical && !pinched && zoom == 1f && Math.abs(shift) > dp(46)) {
                    move(index + (shift < 0 ? 1 : -1));
                }
                shift = 0;
                invalidate();
            } else if (event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                shift = 0;
                invalidate();
            }
            return true;
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            super.onSizeChanged(width, height, oldWidth, oldHeight);
            reset();
            if (active) {
                invalidateRequests();
                for (Frame frame : frames.values()) detach(frame);
                frames.clear();
                scheduleLayoutLoad(ImageStage.RESIZE);
            }
        }

        void reset() {
            zoom = 1f;
            panX = panY = shift = verticalOffset = 0;
            invalidate();
        }

        private void zoomTo(float requested, float x, float y) {
            float next = ReaderGeometry.zoom(requested);
            float ratio = next / zoom;
            panX = ReaderGeometry.anchoredPan(x, getWidth(), panX, ratio);
            panY = ReaderGeometry.anchoredPan(y, getHeight(), panY, ratio);
            zoom = next;
            clampPan();
            invalidate();
        }

        private RectF fit(Drawable image, float factor) {
            float width = Math.max(1, image.getIntrinsicWidth());
            float height = Math.max(1, image.getIntrinsicHeight());
            float scale = Math.min(getWidth() / width, getHeight() / height) * factor;
            return new RectF(-width * scale / 2, -height * scale / 2,
                    width * scale / 2, height * scale / 2);
        }

        private void clampPan() {
            Frame current = frames.get(index);
            if (current == null) return;
            RectF size = fit(current.drawable, zoom);
            panX = ReaderGeometry.clampPan(panX, size.width(), getWidth());
            panY = ReaderGeometry.clampPan(panY, size.height(), getHeight());
        }

        @Override protected boolean verifyDrawable(Drawable drawable) {
            for (Frame frame : frames.values()) if (frame.drawable == drawable) return true;
            return super.verifyDrawable(drawable);
        }

        private float span(int position) {
            Frame frame = frames.get(position);
            if (frame == null) return getHeight();
            return ReaderGeometry.imageSpan(getWidth(), frame.drawable.getIntrinsicWidth(),
                    frame.drawable.getIntrinsicHeight());
        }

        private void scrollVertical(float dy) {
            float requested = verticalOffset + dy;
            float span = span(index);
            if (requested >= span && index + 1 < total) {
                verticalOffset = ReaderGeometry.forwardRemainder(requested, span);
                index++;
                load(ImageStage.MOVE);
            } else if (requested < 0 && index > 0) {
                verticalOffset = ReaderGeometry.backwardRemainder(requested, span(index - 1));
                index--;
                load(ImageStage.MOVE);
            } else {
                verticalOffset = index + 1 == total
                        ? Math.min(Math.max(0, span - getHeight()), Math.max(0, requested))
                        : Math.max(0, requested);
            }
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (vertical && zoom == 1f) {
                float top = -verticalOffset;
                drawVertical(canvas, index - 1, top - span(index - 1));
                drawVertical(canvas, index, top);
                drawVertical(canvas, index + 1, top + span(index));
                return;
            }
            Frame frame = frames.get(index);
            if (frame == null) return;
            RectF rect = fit(frame.drawable, zoom);
            rect.offset(getWidth() / 2f + panX, getHeight() / 2f + panY);
            drawFrame(canvas, index, frame, rect);
        }

        private void drawVertical(Canvas canvas, int position, float top) {
            Frame frame = frames.get(position);
            if (frame == null || top >= getHeight()) return;
            float bottom = top + span(position);
            if (bottom <= 0) return;
            drawFrame(canvas, position, frame, new RectF(0, top, getWidth(), bottom));
        }

        private void drawFrame(Canvas canvas, int position, Frame frame, RectF rect) {
            frame.drawable.setBounds(Math.round(rect.left), Math.round(rect.top),
                    Math.round(rect.right), Math.round(rect.bottom));
            frame.drawable.draw(canvas);
            if (frame.gif && position == index) {
                float left = Math.max(dp(4), rect.left + dp(6));
                float top = Math.max(overlays ? ImageGalleryActivity.this.top.getHeight() + dp(4) : dp(4),
                        rect.top + dp(6));
                float right = Math.min(rect.right, getWidth()) - dp(4);
                if (right - left < dp(34) || top + dp(24) > rect.bottom) return;
                paint.setColor(0xdf222222);
                canvas.drawRoundRect(left, top, left + dp(34), top + dp(24), dp(4), dp(4), paint);
                paint.setColor(Color.WHITE);
                paint.setTextSize(dp(12));
                canvas.drawText("GIF", left + dp(8), top + dp(16), paint);
            }
        }
    }
}







