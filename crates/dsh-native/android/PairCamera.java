package dev.dshnsh;

import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import android.view.Surface;
import android.view.TextureView;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/** The preview is a camera output. The QR worker sees only the newest Y plane. */
public final class PairCamera extends TextureView implements TextureView.SurfaceTextureListener {
    private static final byte[] END = new byte[0];
    private final ArrayBlockingQueue<byte[]> frames = new ArrayBlockingQueue<>(1);
    private final HandlerThread thread = new HandlerThread("PairCamera");
    private final Handler handler;
    private volatile boolean closed;
    private boolean permitted;
    private Size size;
    private int sensor;
    private CameraDevice camera;
    private ImageReader reader;
    private Surface surface;
    private int focus;

    public PairCamera(Context context) {
        super(context);
        thread.start();
        handler = new Handler(thread.getLooper());
        setSurfaceTextureListener(this);
    }

    public void start() {
        post(() -> {
            permitted = true;
            if (isAvailable()) open(getSurfaceTexture());
        });
    }

    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) {
        if (permitted) open(texture);
    }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) { fit(); }
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) { stop(); return true; }

    private static Size resolution(StreamConfigurationMap map) {
        Size result = null;
        int best = Integer.MAX_VALUE;
        for (Size choice : map.getOutputSizes(ImageFormat.YUV_420_888)) {
            if (!Arrays.asList(map.getOutputSizes(SurfaceTexture.class)).contains(choice)) continue;
            int distance = Math.abs(choice.getWidth() - 1280) + Math.abs(choice.getHeight() - 720);
            if (distance < best) {
                best = distance;
                result = choice;
            }
        }
        return result;
    }

    private void open(SurfaceTexture texture) {
        if (closed || size != null) return;
        try {
            CameraManager manager = getContext().getSystemService(CameraManager.class);
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics info = manager.getCameraCharacteristics(id);
                if (info.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) continue;
                size = resolution(info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP));
                if (size == null) continue;
                sensor = info.get(CameraCharacteristics.SENSOR_ORIENTATION);
                for (int mode : info.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)) {
                    if (mode == CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE) { focus = mode; break; }
                    if (mode == CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO) focus = mode;
                }
                texture.setDefaultBufferSize(size.getWidth(), size.getHeight());
                fit();
                surface = new Surface(texture);
                reader = ImageReader.newInstance(size.getWidth(), size.getHeight(), ImageFormat.YUV_420_888, 3);
                reader.setOnImageAvailableListener(this::frame, handler);
                manager.openCamera(id, new CameraDevice.StateCallback() {
                    @Override public void onOpened(CameraDevice device) { configure(device); }
                    @Override public void onDisconnected(CameraDevice device) { device.close(); stop(); }
                    @Override public void onError(CameraDevice device, int code) { device.close(); stop(); }
                }, handler);
                return;
            }
        } catch (Exception ignored) { /* Surface or camera disappeared. */ }
        stop();
    }

    private void fit() {
        if (size == null || getDisplay() == null || getWidth() == 0 || getHeight() == 0) return;
        // TextureView already applies the sensor transform for the natural display.
        int rotation = getDisplay().getRotation() * 90;
        boolean portrait = sensor % 180 != 0;
        float w = portrait ? size.getHeight() : size.getWidth();
        float h = portrait ? size.getWidth() : size.getHeight();
        float scale = rotation % 180 == 0 ? Math.max(getWidth() / w, getHeight() / h)
                                         : Math.max(getWidth() / h, getHeight() / w);
        Matrix matrix = new Matrix();
        matrix.setScale(w * scale / getWidth(), h * scale / getHeight(), getWidth() / 2f, getHeight() / 2f);
        matrix.postRotate(-rotation, getWidth() / 2f, getHeight() / 2f);
        setTransform(matrix);
    }

    private void configure(CameraDevice device) {
        if (closed) { device.close(); return; }
        camera = device;
        try {
            Surface yuv = reader.getSurface();
            CaptureRequest.Builder request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(surface);
            request.addTarget(yuv);
            if (focus != 0) request.set(CaptureRequest.CONTROL_AF_MODE, focus);
            device.createCaptureSession(Arrays.asList(surface, yuv), new CameraCaptureSession.StateCallback() {
                @Override public void onConfigured(CameraCaptureSession session) {
                    if (closed) { session.close(); return; }
                    try { session.setRepeatingRequest(request.build(), null, handler); }
                    catch (Exception failure) { stop(); }
                }
                @Override public void onConfigureFailed(CameraCaptureSession session) { stop(); }
            }, handler);
        } catch (Exception failure) { stop(); }
    }

    private void frame(ImageReader source) {
        if (closed) return;
        try (Image image = source.acquireLatestImage()) {
            if (image == null || !frames.isEmpty()) return;
            Image.Plane y = image.getPlanes()[0]; // YUV_420_888 guarantees a Y pixel stride of 1.
            ByteBuffer data = y.getBuffer();
            int width = image.getWidth();
            int height = image.getHeight();
            byte[] pixels = new byte[4 + width * height];
            ByteBuffer.wrap(pixels).putShort((short)width).putShort((short)height);
            for (int row = 0; row < height; ++row) {
                data.position(row * y.getRowStride());
                data.get(pixels, 4 + row * width, width);
            }
            frames.offer(pixels);
        } catch (RuntimeException failure) { stop(); }
    }

    public byte[] next() throws InterruptedException {
        return frames.poll(10, TimeUnit.SECONDS);
    }

    public synchronized void stop() {
        if (closed) return;
        closed = true;
        frames.clear();
        frames.offer(END);
        handler.post(() -> {
            if (camera != null) camera.close();
            if (reader != null) reader.close();
            if (surface != null) surface.release();
            thread.quitSafely();
        });
    }
}
