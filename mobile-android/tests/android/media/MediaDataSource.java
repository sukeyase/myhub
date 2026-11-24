package android.media;

import java.io.IOException;

/** Minimal desktop test seam; production compiles against the Android framework class. */
public abstract class MediaDataSource implements AutoCloseable {
    public abstract int readAt(long position, byte[] buffer, int offset, int size) throws IOException;
    public abstract long getSize() throws IOException;
    @Override public abstract void close() throws IOException;
}
