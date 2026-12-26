//! NSH hosts WebView2 as a composition visual, not a child HWND. The local UI
//! supplies its measured visible bounds; never accept a target handle or screen coordinates.
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageEncoder, codecs::png::PngEncoder};
use serde::Deserialize;
use serde_json::{Value, json};
use std::ptr::null_mut;
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::*,
    Storage::Xps::{PW_CLIENTONLY, PrintWindow},
    UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
};

#[derive(Deserialize)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Client {
    hwnd: HWND,
    width: i32,
    height: i32,
    dpi: u32,
}

fn foreground() -> Result<Client, &'static str> {
    let mut rect = RECT::default();
    let mut pid = 0;
    // SAFETY: Win32 validates the transient handle; outputs are stack locals.
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null()
            || GetWindowThreadProcessId(hwnd, &mut pid) == 0
            || pid != std::process::id()
            || IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || GetClientRect(hwnd, &mut rect) == 0
        {
            return Err("Focus the app window before capturing");
        }
        let dpi = GetDpiForWindow(hwnd);
        if dpi == 0
            || rect.right <= 0
            || rect.bottom <= 0
            || i64::from(rect.right) * i64::from(rect.bottom) > 16_777_216
        {
            return Err("Invalid or oversized app client area");
        }
        Ok(Client {
            hwnd,
            width: rect.right,
            height: rect.bottom,
            dpi,
        })
    }
}

impl Client {
    fn crop(self, bounds: Bounds) -> Result<(usize, usize, usize, usize), &'static str> {
        let scale = self.dpi as f64 / 96.;
        // Round inward: never include a pixel from an adjacent pane.
        let left = (bounds.x * scale).ceil();
        let top = (bounds.y * scale).ceil();
        let right = ((bounds.x + bounds.width) * scale).floor();
        let bottom = ((bounds.y + bounds.height) * scale).floor();
        if !(left >= 0.
            && top >= 0.
            && right > left
            && bottom > top
            && right <= self.width as f64
            && bottom <= self.height as f64)
        {
            return Err("WebView is not fully inside the app client area");
        }
        Ok((
            left as usize,
            top as usize,
            (right - left) as usize,
            (bottom - top) as usize,
        ))
    }
}

pub(super) fn capture(request: &str) -> Result<Value, &'static str> {
    let bounds = serde_json::from_str(request).map_err(|_| "Invalid WebView bounds")?;
    let client = foreground()?;
    let crop = client.crop(bounds)?;
    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: client.width,
        biHeight: -client.height, // top-down, four bytes per pixel
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        ..Default::default()
    };
    let mut bits = null_mut();
    // SAFETY: the memory DC and DIB are private to this call. Destroy the DC
    // before the bitmap so that the bitmap is no longer selected on any exit.
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return Err("Cannot allocate capture context");
        }
        let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        let result = (|| {
            if bitmap.is_null() || bits.is_null() || SelectObject(dc, bitmap).is_null() {
                return Err("Cannot allocate capture bitmap");
            }
            let len = client.width as usize * client.height as usize * 4;
            bits.cast::<u8>().write_bytes(0, len);
            const PW_RENDERFULLCONTENT: u32 = 2;
            if foreground()? != client
                || PrintWindow(client.hwnd, dc, PW_CLIENTONLY | PW_RENDERFULLCONTENT) == 0
                || GdiFlush() == 0
                || foreground()? != client
            {
                return Err("App window changed or could not be captured");
            }
            // Only the cropped RGB pixels leave the DIB. Never fall back to the desktop.
            encode(
                std::slice::from_raw_parts(bits.cast::<u8>(), len),
                client.width as usize,
                crop,
            )
        })();
        DeleteDC(dc);
        if !bitmap.is_null() {
            DeleteObject(bitmap);
        }
        result
    }
}

/// Row-major HUD luminance, sampled from the same cropped RGB buffer as the PNG.
fn luminance_grid(rgb: &[u8], width: usize, height: usize) -> Vec<u8> {
    const COLS: usize = 64;
    const ROWS: usize = 48;
    let mut grid = Vec::with_capacity(COLS * ROWS);
    for row in 0..ROWS {
        let y = (2 * row + 1) * height / (2 * ROWS);
        for col in 0..COLS {
            let x = (2 * col + 1) * width / (2 * COLS);
            let i = (y * width + x) * 3;
            let luma = 0.2126 * f64::from(rgb[i])
                + 0.7152 * f64::from(rgb[i + 1])
                + 0.0722 * f64::from(rgb[i + 2]);
            grid.push(luma.round() as u8);
        }
    }
    grid
}

fn encode(
    bgra: &[u8],
    stride: usize,
    (x, y, width, height): (usize, usize, usize, usize),
) -> Result<Value, &'static str> {
    let mut rgb = Vec::with_capacity(width * height * 3);
    for row in y..y + height {
        let start = (row * stride + x) * 4;
        for pixel in bgra[start..start + width * 4].chunks_exact(4) {
            rgb.extend_from_slice(&[pixel[2], pixel[1], pixel[0]]);
        }
    }
    if rgb.chunks_exact(3).all(|p| p == &rgb[..3]) {
        return Err("WebView capture was blank");
    }
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(
            &rgb,
            width as u32,
            height as u32,
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|_| "Cannot encode WebView PNG")?;
    Ok(json!({
        "width": width,
        "height": height,
        "dataUrl": format!("data:image/png;base64,{}", STANDARD.encode(png)),
        "luminanceGrid": luminance_grid(&rgb, width, height),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpi_rounds_inward_and_rejects_stale_rects() {
        let client = Client {
            hwnd: null_mut(),
            width: 120,
            height: 90,
            dpi: 144,
        };
        let crop = |x, width| {
            client.crop(Bounds {
                x,
                y: 1.,
                width,
                height: 20.,
            })
        };
        assert_eq!(crop(1., 10.), Ok((2, 2, 14, 29)));
        for (x, w) in [(-2., 20.), (0., 81.), (0., 0.), (0., -1.), (f64::NAN, 10.)] {
            assert!(crop(x, w).is_err());
        }
        assert!(capture("{}").is_err());
    }

    #[test]
    fn luminance_uses_only_crop_in_row_major_order() {
        let mut bgra = [255; 3 * 3 * 4];
        bgra[16..24].copy_from_slice(&[0, 0, 255, 0, 0, 255, 0, 0]);
        bgra[28..36].copy_from_slice(&[255, 0, 0, 0, 0, 0, 0, 255]);
        let value = encode(&bgra, 3, (1, 1, 2, 2)).unwrap();
        let grid = value["luminanceGrid"].as_array().unwrap();
        assert_eq!(grid.len(), 64 * 48);
        for (i, cell) in grid.iter().enumerate() {
            let quadrant = (i / 64 / 24) * 2 + i % 64 / 32;
            assert_eq!(cell, &[54, 182, 18, 0][quadrant]);
        }
    }

    #[test]
    fn only_selected_pixels_reach_png() {
        let mut pixels = [0; 3 * 3 * 4];
        assert!(encode(&pixels, 3, (1, 1, 2, 2)).is_err());
        pixels[16..24].copy_from_slice(&[1, 2, 3, 0, 4, 5, 6, 255]);
        let value = encode(&pixels, 3, (1, 1, 2, 2)).unwrap();
        let bytes = STANDARD
            .decode(
                value["dataUrl"]
                    .as_str()
                    .unwrap()
                    .strip_prefix("data:image/png;base64,")
                    .unwrap(),
            )
            .unwrap();
        let image = image::load_from_memory(&bytes).unwrap().to_rgb8();
        assert_eq!(image.dimensions(), (2, 2));
        assert_eq!(image.into_raw(), [3, 2, 1, 6, 5, 4, 0, 0, 0, 0, 0, 0]);
    }
}
