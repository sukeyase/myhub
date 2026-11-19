package io.github.sukeyase.myhub.mobile;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.LruCache;

import java.io.IOException;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.FutureTask;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Coordinates thumbnails on the main thread and reads them on separate, bounded workers. */
final class CoverLoader {
    private static final int MAX_EDGE = 320;
    private static final int MAX_WORKERS = 2;
    private static final long RETRY_DELAY_MS = 10_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(
            MAX_WORKERS, MAX_WORKERS, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(MAX_WORKERS));
    private final LruCache<String, Bitmap> memory = new LruCache<String, Bitmap>(6 * 1024 * 1024) {
        @Override
        protected int sizeOf(String coverId, Bitmap bitmap) {
            return bitmap.getAllocationByteCount();
        }
    };
    private final LruCache<String, Long> retryAfter = new LruCache<>(96);
    private final Map<String, Request> active = new HashMap<>();
    private Set<String> visible = Collections.emptySet();
    private LanClient.Session session;
    private Runnable observer;

    CoverLoader() {
        workers.allowCoreThreadTimeOut(true);
    }

    void attach(Runnable listener) {
        observer = listener;
    }

    void detach(Runnable listener) {
        if (observer != listener) return;
        observer = null;
        clearVisible();
    }

    void setSession(LanClient.Session next) {
        if (session == next) return;
        session = next;
        clearCache();
    }

    void clearCache() {
        clearVisible();
        memory.evictAll();
        retryAfter.evictAll();
    }

    void clearVisible() {
        visible = Collections.emptySet();
        for (Request request : active.values()) {
            request.task.cancel(true);
            workers.remove(request.task);
        }
        active.clear();
    }

    Bitmap cached(String coverId) {
        return memory.get(coverId);
    }

    void show(Set<String> coverIds) {
        if (session == null || observer == null) return;
        visible = coverIds;
        schedule();
    }

    private void schedule() {
        long now = SystemClock.elapsedRealtime();
        for (String coverId : visible) {
            if (active.size() >= MAX_WORKERS) return;
            if (active.containsKey(coverId) || memory.get(coverId) != null) continue;
            Long nextAttempt = retryAfter.get(coverId);
            if (nextAttempt != null && now < nextAttempt) continue;

            Request request = new Request(session, coverId);
            active.put(coverId, request);
            workers.execute(request.task);
        }
    }

    private void finish(Request request, Bitmap bitmap) {
        if (active.get(request.coverId) != request) return;
        active.remove(request.coverId);
        if (bitmap == null) {
            retryAfter.put(request.coverId, SystemClock.elapsedRealtime() + RETRY_DELAY_MS);
        } else {
            retryAfter.remove(request.coverId);
            memory.put(request.coverId, bitmap);
            if (observer != null) observer.run();
        }
        schedule();
    }

    private static Bitmap read(LanClient.Session session, String coverId) {
        try {
            byte[] bytes = LanClient.cover(session, coverId);
            if (bytes == null || Thread.currentThread().isInterrupted()) return null;

            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
            if (!"image/png".equals(options.outMimeType)
                    || options.outWidth < 1 || options.outHeight < 1
                    || options.outWidth > MAX_EDGE || options.outHeight > MAX_EDGE) {
                return null;
            }

            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IOException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private final class Request {
        final String coverId;
        final FutureTask<Void> task;

        Request(LanClient.Session session, String coverId) {
            this.coverId = coverId;
            task = new FutureTask<>(() -> {
                Bitmap bitmap = read(session, coverId);
                main.post(() -> finish(this, bitmap));
                return null;
            });
        }
    }
}
