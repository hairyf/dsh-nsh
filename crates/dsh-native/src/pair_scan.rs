use nsh_core::prelude::*;
use zune_jpeg::JpegDecoder;
use zune_jpeg::zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};

const MAX_SIDE: usize = 1600;
const MAX_BYTES: usize = 4 * 1024 * 1024;

/// Decode on the device, independent of the active (possibly remote) backend.
#[module]
pub(crate) struct PairScan;

#[module]
impl PairScan {
    /// Read a single UTF-8 QR code from a camera JPEG, or null if not unambiguous.
    pub(crate) async fn decode(jpeg: Vec<u8>) -> Result<Option<String>, String> {
        super::shared_runtime()
            .spawn_blocking(move || decode_photo(&jpeg))
            .await
            .map_err(|_| "QR decoding failed".to_owned())
    }
}

fn decode_photo(jpeg: &[u8]) -> Option<String> {
    if jpeg.is_empty() || jpeg.len() > MAX_BYTES {
        return None;
    }
    // Decode only the luminance plane and limit dimensions before allocating pixels.
    let options = DecoderOptions::default()
        .set_max_width(MAX_SIDE)
        .set_max_height(MAX_SIDE)
        .jpeg_set_out_colorspace(ColorSpace::Luma);
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(jpeg), options);
    let pixels = decoder.decode().ok()?;
    let (width, height) = decoder.dimensions()?;
    if pixels.len() != width * height {
        return None;
    }
    let mut scanner = quircs::Quirc::default();
    let mut codes = scanner
        .identify(width, height, &pixels)
        .flatten()
        .filter_map(|code| code.decode().ok());
    // Never pick an arbitrary computer if the picture contains several codes.
    let first = codes.next()?;
    if first.payload.is_empty() || codes.next().is_some() {
        return None;
    }
    String::from_utf8(first.payload).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, codecs::jpeg::JpegEncoder};
    use qrcode::{Color, QrCode};

    fn jpeg(image: &RgbImage) -> Vec<u8> {
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, 85)
            .encode_image(image)
            .unwrap();
        bytes
    }

    fn draw(image: &mut RgbImage, left: u32, text: &str) {
        let code = QrCode::new(text).unwrap();
        let side = code.width() as u32 * 6;
        for y in 0..side {
            for x in 0..side {
                if code[((x / 6) as usize, (y / 6) as usize)] == Color::Dark {
                    image.put_pixel(left + x, 40 + y, Rgb([15, 20, 25]));
                }
            }
        }
    }

    #[test]
    fn reads_rotated_camera_jpeg_without_changing_payload() {
        let link = format!(
            "dshgo://pair?v=1&k={}&s=AA&a=192.0.2.1:4820",
            "A".repeat(43)
        );
        let mut image = RgbImage::from_pixel(420, 380, Rgb([242, 244, 245]));
        draw(&mut image, 65, &link);
        let photo = jpeg(&image::imageops::rotate90(&image));
        let result = super::super::shared_runtime().block_on(PairScan::decode(photo));
        assert_eq!(result, Ok(Some(link)));
    }

    #[test]
    fn rejects_ambiguous_and_blank_photos() {
        let mut image = RgbImage::from_pixel(600, 300, Rgb([255; 3]));
        assert_eq!(decode_photo(&jpeg(&image)), None);
        draw(&mut image, 50, "first");
        draw(&mut image, 365, "second");
        assert_eq!(decode_photo(&jpeg(&image)), None);
    }

    #[test]
    fn rejects_corrupt_and_oversize_photos() {
        assert_eq!(decode_photo(&[0xff, 0xd8, 0]), None);
        let mut image = RgbImage::from_pixel(MAX_SIDE as u32 + 1, 300, Rgb([255; 3]));
        draw(&mut image, 40, "oversize");
        assert_eq!(decode_photo(&jpeg(&image)), None);
        let mut bytes = jpeg(&image::imageops::crop_imm(&image, 0, 0, 300, 300).to_image());
        assert_eq!(decode_photo(&bytes).as_deref(), Some("oversize"));
        bytes.resize(MAX_BYTES + 1, 0);
        assert_eq!(decode_photo(&bytes), None);
    }
}
