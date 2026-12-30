use nsh_core::prelude::*;
use std::sync::{Arc, Mutex};

#[derive(JsObject)]
pub struct ScanFrame {
    pub preview: Option<String>,
    pub value: Option<String>,
}

/// A camera belongs to one dialog, never to the selected device's backend.
#[class]
pub struct PairScan {
    camera: Arc<Mutex<Option<platform::Camera>>>,
}

#[class]
impl PairScan {
    /// Prepare one scanner. Camera permission is requested on the first frame.
    pub fn new() -> Self {
        Self {
            camera: Arc::default(),
        }
    }

    /// Read a live preview and decode a single QR code when visible.
    pub async fn next_frame(this: Instance<Self>) -> Result<ScanFrame, JsError> {
        let camera = this.with(|this| Arc::clone(&this.camera));
        blocking(move || {
            let mut camera = camera.lock().map_err(|_| "ERR_CAMERA_BACKEND")?;
            if camera.is_none() {
                *camera = Some(platform::Camera::open()?);
            }
            camera.as_ref().unwrap().next_frame()
        })
        .await
        .unwrap_or(Err("ERR_CAMERA_BACKEND"))
        .map_err(|code| JsError::Error("Cannot scan pairing code".into()).with_code(code))
    }

    /// Stop preview and release the camera before opening another scanner.
    pub async fn close(this: Instance<Self>) {
        let camera = this.with(|this| Arc::clone(&this.camera));
        let _ = blocking(move || {
            if let Ok(mut camera) = camera.lock() {
                camera.take();
            }
        })
        .await;
    }
}

impl Default for PairScan {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod platform {
    pub struct Camera;
    impl Camera {
        pub fn open() -> Result<Self, &'static str> {
            Err("ERR_CAMERA_NOT_AVAILABLE")
        }
        pub fn next_frame(&self) -> Result<super::ScanFrame, &'static str> {
            Err("ERR_CAMERA_NOT_AVAILABLE")
        }
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
mod platform {
    use super::ScanFrame;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use image::{ExtendedColorType, codecs::jpeg::JpegEncoder};
    use nsh_camera::{CameraDevice, CameraPosition, PermissionState, PreviewStream};

    pub struct Camera {
        preview: PreviewStream,
        _device: CameraDevice,
    }

    impl Camera {
        pub fn open() -> Result<Self, &'static str> {
            let camera = nsh_camera::Camera::new();
            if camera.request_permission().map_err(|e| e.code())? != PermissionState::Granted {
                return Err("ERR_CAMERA_PERMISSION_DENIED");
            }
            let devices = camera.devices().map_err(|e| e.code())?;
            let selected = devices
                .iter()
                .find(|d| d.position == CameraPosition::Back)
                .or_else(|| devices.first())
                .ok_or("ERR_CAMERA_NOT_AVAILABLE")?;
            let device = camera.open(&selected.id).map_err(|e| e.code())?;
            let preview = device.start_preview().map_err(|e| e.code())?;
            Ok(Self {
                preview,
                _device: device,
            })
        }

        pub fn next_frame(&self) -> Result<ScanFrame, &'static str> {
            let frame = self.preview.next_frame().map_err(|e| e.code())?;
            let size = frame.resolution;
            let image = image::RgbaImage::from_raw(size.width, size.height, frame.data)
                .ok_or("ERR_CAMERA_BACKEND")?;
            let value = super::decode(&image);
            if value.is_some() {
                return Ok(ScanFrame {
                    preview: None,
                    value,
                });
            }
            let mut jpeg = Vec::new();
            let rgb = image::DynamicImage::ImageRgba8(image).into_rgb8();
            JpegEncoder::new_with_quality(&mut jpeg, 65)
                .encode(&rgb, size.width, size.height, ExtendedColorType::Rgb8)
                .map_err(|_| "ERR_CAMERA_BACKEND")?;
            let preview = format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg));
            Ok(ScanFrame {
                preview: Some(preview),
                value: None,
            })
        }
    }
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
fn decode(image: &image::RgbaImage) -> Option<String> {
    let gray = image::imageops::grayscale(image);
    let mut scanner = quircs::Quirc::default();
    let mut codes = scanner
        .identify(gray.width() as usize, gray.height() as usize, &gray)
        .flatten()
        .filter_map(|code| code.decode().ok());
    // Never pick an arbitrary computer if the camera sees more than one code.
    let first = codes.next()?;
    if first.payload.is_empty() || codes.next().is_some() {
        return None;
    }
    String::from_utf8(first.payload).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use qrcode::{Color, QrCode};

    fn draw(image: &mut RgbaImage, left: u32, text: &str) {
        let code = QrCode::new(text).unwrap();
        let side = code.width() as u32 * 6;
        for y in 0..side {
            for x in 0..side {
                if code[((x / 6) as usize, (y / 6) as usize)] == Color::Dark {
                    image.put_pixel(left + x, 40 + y, Rgba([15, 20, 25, 255]));
                }
            }
        }
    }

    #[test]
    fn reads_rotated_preview_without_changing_payload() {
        let link = format!("dnsh://pair?v=1&k={}&s=AA&a=192.0.2.1:4820", "A".repeat(43));
        let mut image = RgbaImage::from_pixel(420, 380, Rgba([242, 244, 245, 255]));
        draw(&mut image, 65, &link);
        assert_eq!(decode(&image::imageops::rotate90(&image)), Some(link));
    }

    #[test]
    fn skips_ambiguous_and_blank_frames() {
        let mut image = RgbaImage::from_pixel(600, 300, Rgba([255; 4]));
        assert_eq!(decode(&image), None);
        draw(&mut image, 50, "first");
        draw(&mut image, 365, "second");
        assert_eq!(decode(&image), None);
    }
}
