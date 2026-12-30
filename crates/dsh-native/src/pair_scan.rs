use nsh_core::prelude::*;
use std::sync::{Arc, Mutex};

#[derive(JsObject)]
pub struct ScanFrame {
    pub preview: Option<String>,
    pub value: Option<String>,
}

/// The iOS capture stream belongs to one scan page.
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

#[cfg(not(target_os = "ios"))]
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

#[cfg(target_os = "ios")]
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
            let gray = image::imageops::grayscale(&image);
            let value = super::decode(
                &mut quircs::Quirc::default(),
                size.width as usize,
                size.height as usize,
                &gray,
            );
            let mut jpeg = Vec::new();
            let rgb = image::DynamicImage::ImageRgba8(image).into_rgb8();
            JpegEncoder::new_with_quality(&mut jpeg, 65)
                .encode(&rgb, size.width, size.height, ExtendedColorType::Rgb8)
                .map_err(|_| "ERR_CAMERA_BACKEND")?;
            let preview = format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg));
            Ok(ScanFrame {
                preview: Some(preview),
                value,
            })
        }
    }
}

#[cfg(any(target_os = "android", target_os = "ios", test))]
pub(crate) fn decode(
    scanner: &mut quircs::Quirc,
    width: usize,
    height: usize,
    gray: &[u8],
) -> Option<String> {
    if width.checked_mul(height) != Some(gray.len()) || width < 21 || height < 21 {
        return None;
    }
    // Keep all finder patterns in view, including small codes near the edges.
    // Quirc uses a single global threshold. Under uneven light, retry with
    // local contrast from overlapping 32px neighbourhoods.
    let mut read = |pixels: &[u8]| {
        let mut codes = scanner
            .identify(width, height, pixels)
            .flatten()
            .filter_map(|code| code.decode().ok());
        let first = codes.next()?;
        // A second payload makes the choice ambiguous, even on a retry.
        Some(if first.payload.is_empty() || codes.next().is_some() {
            None
        } else {
            String::from_utf8(first.payload).ok()
        })
    };
    if let Some(result) = read(gray) {
        return result;
    }
    let mut local = vec![0; gray.len()];
    for y in (0..height).step_by(16) {
        for x in (0..width).step_by(16) {
            let mut min = u8::MAX;
            let mut max = u8::MIN;
            for row in (y.saturating_sub(8)..height.min(y + 24)).step_by(2) {
                for &value in gray
                    [row * width + x.saturating_sub(8)..row * width + width.min(x + 24)]
                    .iter()
                    .step_by(2)
                {
                    min = min.min(value);
                    max = max.max(value);
                }
            }
            let threshold = min.midpoint(max);
            for row in y..height.min(y + 16) {
                for i in row * width + x..row * width + width.min(x + 16) {
                    local[i] = if max - min >= 12 && gray[i] <= threshold {
                        0
                    } else {
                        255
                    };
                }
            }
        }
    }
    read(&local).flatten()
}

#[cfg(test)]
mod tests {
    use image::{Rgba, RgbaImage};
    use qrcode::{Color, QrCode};

    fn scan(image: &RgbaImage) -> Option<String> {
        super::decode(
            &mut quircs::Quirc::default(),
            image.width() as usize,
            image.height() as usize,
            &image::imageops::grayscale(image),
        )
    }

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
        assert_eq!(scan(&image::imageops::rotate90(&image)), Some(link));
    }

    #[test]
    fn reads_small_iroh_code_off_center_in_uneven_light() {
        let link = format!(
            "dnsh://pair?v=1&k={}&s={}&n=Desktop&t=iroh%3A%2F%2F{}&i=192.168.1.5:54120,aps1-1.relay.n0.iroh.link.",
            "A".repeat(43),
            "B".repeat(42) + "A",
            "a7".repeat(32)
        );
        let code = QrCode::new(&link).unwrap();
        let mut pixels = vec![185; 1280 * 720];
        for y in 0..720usize {
            for x in 0..1280usize {
                let c = (x.wrapping_sub(840) / 3, y.wrapping_sub(300) / 3);
                let dark = c.0 < code.width() && c.1 < code.width() && code[c] == Color::Dark;
                let light = if x < 450 { 185 } else { (y / 6) as u8 };
                pixels[y * 1280 + x] = light + if dark { 4 } else { 38 };
            }
        }
        assert_eq!(
            super::decode(&mut quircs::Quirc::default(), 1280, 720, &pixels),
            Some(link)
        );
    }

    #[test]
    fn skips_ambiguous_and_blank_frames() {
        let mut image = RgbaImage::from_pixel(600, 300, Rgba([255; 4]));
        assert_eq!(scan(&image), None);
        draw(&mut image, 50, "first");
        draw(&mut image, 365, "second");
        assert_eq!(scan(&image), None);
    }
}
