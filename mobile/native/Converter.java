package com.wellsey001.snippy;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Collections;

// Turns photos and videos the phone can read, but Snippy's page can't, into ones it can:
// JPG pictures, and MP4 videos (H.264 with AAC sound). HDR videos become ordinary ones.
@OptIn(markerClass = UnstableApi.class)
final class Converter {
    interface Done { void ok(); void failed(String why); }
    interface Progress { void at(int percent); }

    private Transformer running;
    private final Handler main = new Handler(Looper.getMainLooper());

    private static final int MAX_SIDE = 4096;

    static void picture(File in, File out) throws Exception {
        Bitmap b;
        if (Build.VERSION.SDK_INT >= 28) {
            b = ImageDecoder.decodeBitmap(ImageDecoder.createSource(in), (d, info, src) -> {
                d.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int big = Math.max(info.getSize().getWidth(), info.getSize().getHeight());
                if (big > MAX_SIDE) d.setTargetSize(Math.max(1, info.getSize().getWidth() * MAX_SIDE / big), Math.max(1, info.getSize().getHeight() * MAX_SIDE / big));
            });
        } else b = BitmapFactory.decodeFile(in.getPath());
        if (b == null) throw new Exception("the phone can't read this picture");
        try (FileOutputStream o = new FileOutputStream(out)) {
            if (!b.compress(Bitmap.CompressFormat.JPEG, 94, o)) throw new Exception("the picture couldn't be written");
        } finally { b.recycle(); }
    }

    // Answers on the main thread.
    void video(Context c, File in, File out, boolean soundOnly, Progress progress, Done done) {
        main.post(() -> {
            try {
                EditedMediaItem.Builder item = new EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(in)));
                if (soundOnly) item.setRemoveVideo(true);
                else {
                    int h = heightToUse(in);
                    if (h > 0) item.setEffects(new Effects(Collections.emptyList(), Collections.singletonList(Presentation.createForHeight(h))));
                }
                Composition.Builder comp = new Composition.Builder(new EditedMediaItemSequence.Builder(item.build()).build());
                if (Build.VERSION.SDK_INT >= 29) comp.setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL);
                Transformer t = new Transformer.Builder(c)
                    .setVideoMimeType(MimeTypes.VIDEO_H264)
                    .setAudioMimeType(MimeTypes.AUDIO_AAC)
                    .addListener(new Transformer.Listener() {
                        @Override public void onCompleted(Composition x, ExportResult r) { running = null; done.ok(); }
                        @Override public void onError(Composition x, ExportResult r, ExportException e) { running = null; done.failed(e.getErrorCodeName() + (e.getCause() != null ? ": " + e.getCause().getMessage() : "")); }
                    }).build();
                running = t;
                t.start(comp.build(), out.getPath());
                main.postDelayed(new Runnable() {
                    private final ProgressHolder p = new ProgressHolder();
                    @Override public void run() {
                        if (running != t) return;
                        if (t.getProgress(p) == Transformer.PROGRESS_STATE_AVAILABLE) progress.at(p.progress);
                        main.postDelayed(this, 400);
                    }
                }, 400);
            } catch (Exception e) {
                running = null;
                done.failed(String.valueOf(e.getMessage()));
            }
        });
    }

    void cancel() {
        main.post(() -> { if (running != null) { Transformer t = running; running = null; t.cancel(); } });
    }

    // Bigger than 1080p is brought down to it (the most Snippy exports); 0 keeps the size.
    private static int heightToUse(File in) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(in.getPath());
            int w = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            int h = Integer.parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            String turn = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            if ("90".equals(turn) || "270".equals(turn)) { int x = w; w = h; h = x; }
            int small = Math.min(w, h);
            return small > 1088 ? Math.round(h * 1080f / small / 2) * 2 : 0;
        } catch (Exception e) {
            return 0;
        } finally {
            try { r.release(); } catch (Exception ignored) { /* done with it */ }
        }
    }
}
