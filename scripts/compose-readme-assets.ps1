$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $root "assets"
$outDir = Join-Path $root "docs\assets"
New-Item -ItemType Directory -Force $outDir | Out-Null

function New-RoundedRectPath {
    param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $R * 2
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function Build-AppIcon {
    param([string]$OutPath)
    $size = 1024
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $outer = New-RoundedRectPath 0 0 $size $size 192
    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 9, 9, 11))
    $g.FillPath($bgBrush, $outer)

    $inner = New-RoundedRectPath 56 56 ($size - 112) ($size - 112) 144
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 39, 39, 42), 8)
    $g.DrawPath($borderPen, $inner)

    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $leftBar = New-RoundedRectPath 232 256 88 512 16
    $rightBar = New-RoundedRectPath 704 256 88 512 16
    $g.FillPath($white, $leftBar)
    $g.FillPath($white, $rightBar)

    $chevronPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 80)
    $chevronPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Square
    $chevronPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Square
    $chevronPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter
    $pts = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF(376, 288)),
        (New-Object System.Drawing.PointF(624, 512)),
        (New-Object System.Drawing.PointF(376, 736))
    )
    $g.DrawLines($chevronPen, $pts)

    $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
    Write-Host "Wrote $OutPath"
}

function Compose-OnStudioBg {
    param(
        [string]$BgPath,
        [string]$ShotPath,
        [string]$OutPath,
        [bool]$IsDark,
        [string]$Caption
    )
    $W = 1920
    $H = 1080
    $canvas = New-Object System.Drawing.Bitmap($W, $H)
    $g = [System.Drawing.Graphics]::FromImage($canvas)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    $bg = [System.Drawing.Image]::FromFile($BgPath)
    $g.DrawImage($bg, 0, 0, $W, $H)
    $bg.Dispose()

    $shot = [System.Drawing.Image]::FromFile($ShotPath)
    $maxW = 1600.0
    $maxH = 900.0
    $scale = [Math]::Min($maxW / $shot.Width, $maxH / $shot.Height)
    $drawW = [int]([Math]::Round($shot.Width * $scale))
    $drawH = [int]([Math]::Round($shot.Height * $scale))
    $x = [int](($W - $drawW) / 2)
    $y = [int](($H - $drawH) / 2) - 8

    for ($i = 16; $i -ge 1; $i--) {
        $alpha = if ($IsDark) { [int](8 + (16 - $i) * 2.2) } else { [int](4 + (16 - $i) * 1.1) }
        $pad = $i * 3
        $shadowPath = New-RoundedRectPath ($x - $pad / 2) ($y + $i * 1.8) ($drawW + $pad) ($drawH + $pad / 2) 18
        $shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb($alpha, 0, 0, 0))
        $g.FillPath($shadowBrush, $shadowPath)
        $shadowBrush.Dispose()
        $shadowPath.Dispose()
    }

    $clipPath = New-RoundedRectPath $x $y $drawW $drawH 14
    $state = $g.Save()
    $g.SetClip($clipPath)
    $g.DrawImage($shot, $x, $y, $drawW, $drawH)
    $g.Restore($state)

    $borderColor = if ($IsDark) {
        [System.Drawing.Color]::FromArgb(140, 255, 255, 255)
    } else {
        [System.Drawing.Color]::FromArgb(70, 0, 0, 0)
    }
    $pen = New-Object System.Drawing.Pen($borderColor, 1.5)
    $g.DrawPath($pen, $clipPath)
    $pen.Dispose()
    $clipPath.Dispose()
    $shot.Dispose()

    if ($Caption) {
        $font = New-Object System.Drawing.Font("Consolas", 13, [System.Drawing.FontStyle]::Regular)
        $txtColor = if ($IsDark) {
            [System.Drawing.Color]::FromArgb(165, 250, 250, 250)
        } else {
            [System.Drawing.Color]::FromArgb(165, 24, 24, 27)
        }
        $brush = New-Object System.Drawing.SolidBrush($txtColor)
        $sz = $g.MeasureString($Caption, $font)
        $g.DrawString($Caption, $font, $brush, (($W - $sz.Width) / 2), ($H - 44))
        $brush.Dispose()
        $font.Dispose()
    }

    $canvas.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $canvas.Dispose()
    Write-Host "Wrote $OutPath"
}

function Parse-TermColor {
    param($Val, [System.Drawing.Color]$Fallback)
    if ($null -eq $Val -or $Val -eq "" -or $Val -eq "reset") { return $Fallback }
    if ($Val -is [string]) {
        if ($Val.StartsWith("#") -and $Val.Length -ge 7) {
            try { return [System.Drawing.ColorTranslator]::FromHtml($Val.Substring(0, 7)) } catch { return $Fallback }
        }
        if ($Val -match '^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$') {
            $r = [Math]::Min(255, [int]$Matches[1])
            $gr = [Math]::Min(255, [int]$Matches[2])
            $b = [Math]::Min(255, [int]$Matches[3])
            $a = if ($Matches[4]) { [int]([Math]::Round([Math]::Min(1.0, [double]$Matches[4]) * 255)) } else { 255 }
            return [System.Drawing.Color]::FromArgb($a, $r, $gr, $b)
        }
        switch ($Val.ToLowerInvariant()) {
            "black" { return [System.Drawing.Color]::FromArgb(18, 18, 22) }
            "white" { return [System.Drawing.Color]::FromArgb(245, 245, 247) }
            "gray" { return [System.Drawing.Color]::FromArgb(140, 140, 148) }
            "darkgray" { return [System.Drawing.Color]::FromArgb(95, 95, 105) }
            "red" { return [System.Drawing.Color]::FromArgb(239, 68, 68) }
            "yellow" { return [System.Drawing.Color]::FromArgb(234, 179, 8) }
            default { return $Fallback }
        }
    }
    return $Fallback
}

function Render-TuiCellJson {
    param([string]$JsonPath, [string]$OutPath, [bool]$IsDark)
    $raw = Get-Content -Raw -Encoding UTF8 $JsonPath | ConvertFrom-Json
    $grid = if ($raw.rows -is [array]) { $raw.rows } elseif ($raw.cells -is [array]) { $raw.cells } else { $null }
    $rows = if ($grid) { $grid.Count } elseif ($raw.height) { [int]$raw.height } elseif ($raw.rows -is [int]) { [int]$raw.rows } else { 40 }
    $cols = if ($grid -and $grid.Count -gt 0 -and $grid[0] -is [array]) { $grid[0].Count } elseif ($raw.width) { [int]$raw.width } elseif ($raw.cols) { [int]$raw.cols } else { 140 }

    $cellW = 10.2
    $cellH = 20.0
    $padX = 24
    $padTop = 44
    $padBot = 20
    $imgW = [int]([Math]::Ceiling($cols * $cellW + $padX * 2))
    $imgH = [int]([Math]::Ceiling($rows * $cellH + $padTop + $padBot))

    $bmp = New-Object System.Drawing.Bitmap($imgW, $imgH)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

    $defBg = if ($IsDark) { [System.Drawing.Color]::FromArgb(255, 12, 12, 14) } else { [System.Drawing.Color]::FromArgb(255, 250, 250, 252) }
    $defFg = if ($IsDark) { [System.Drawing.Color]::FromArgb(255, 244, 244, 245) } else { [System.Drawing.Color]::FromArgb(255, 24, 24, 27) }
    $barBg = if ($IsDark) { [System.Drawing.Color]::FromArgb(255, 22, 22, 26) } else { [System.Drawing.Color]::FromArgb(255, 236, 236, 240) }
    $mutedFg = if ($IsDark) { [System.Drawing.Color]::FromArgb(255, 161, 161, 170) } else { [System.Drawing.Color]::FromArgb(255, 113, 113, 122) }

    $g.Clear($defBg)
    $barBrush = New-Object System.Drawing.SolidBrush($barBg)
    $g.FillRectangle($barBrush, 0, 0, $imgW, 34)
    $barBrush.Dispose()

    $dotBrush = New-Object System.Drawing.SolidBrush($mutedFg)
    $g.FillEllipse($dotBrush, 16, 12, 10, 10)
    $g.FillEllipse($dotBrush, 34, 12, 10, 10)
    $g.FillEllipse($dotBrush, 52, 12, 10, 10)
    $titleFont = New-Object System.Drawing.Font("Consolas", 10, [System.Drawing.FontStyle]::Regular)
    $g.DrawString("dsh-nsh --target tui · profile nsh", $titleFont, $dotBrush, 78, 9)
    $titleFont.Dispose()
    $dotBrush.Dispose()

    $fontReg = New-Object System.Drawing.Font("Consolas", 11.5, [System.Drawing.FontStyle]::Regular)
    $fontBold = New-Object System.Drawing.Font("Consolas", 11.5, [System.Drawing.FontStyle]::Bold)

    if ($raw.lines) {
        for ($r = 0; $r -lt $raw.lines.Count; $r++) {
            $line = [string]$raw.lines[$r]
            $fgBrush = New-Object System.Drawing.SolidBrush($defFg)
            $g.DrawString($line, $fontReg, $fgBrush, $padX, ($padTop + $r * $cellH))
            $fgBrush.Dispose()
        }
    } elseif ($grid) {
        for ($r = 0; $r -lt $grid.Count; $r++) {
            $rowCells = $grid[$r]
            for ($c = 0; $c -lt $rowCells.Count; $c++) {
                $cell = $rowCells[$c]
                $ch = if ($cell.ch) { [string]$cell.ch } elseif ($cell.symbol) { [string]$cell.symbol } else { " " }
                $bgCol = Parse-TermColor $cell.bg $defBg
                $fgCol = Parse-TermColor $cell.fg $defFg
                if ($cell.dim) {
                    $fgCol = [System.Drawing.Color]::FromArgb(145, $fgCol.R, $fgCol.G, $fgCol.B)
                }
                $px = $padX + $c * $cellW
                $py = $padTop + $r * $cellH
                if ($bgCol -ne $defBg) {
                    $b = New-Object System.Drawing.SolidBrush($bgCol)
                    $g.FillRectangle($b, $px, $py, $cellW + 0.6, $cellH + 0.6)
                    $b.Dispose()
                }
                if ($ch -ne " " -and $ch -ne "") {
                    $f = if ($cell.bold) { $fontBold } else { $fontReg }
                    $fb = New-Object System.Drawing.SolidBrush($fgCol)
                    $g.DrawString($ch, $f, $fb, $px, $py)
                    $fb.Dispose()
                }
            }
        }
    }

    $fontReg.Dispose()
    $fontBold.Dispose()
    $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
    Write-Host "Rendered $OutPath"
}

Build-AppIcon (Join-Path $assets "icon.png")

if (Test-Path (Join-Path $assets "raw-app-dark.png")) {
    Compose-OnStudioBg (Join-Path $assets "bg-dark.jpg") (Join-Path $assets "raw-app-dark.png") (Join-Path $outDir "hero-dark.png") $true "dsh-nsh · Native Desktop App (Dark)"
}
if (Test-Path (Join-Path $assets "raw-app-light.png")) {
    Compose-OnStudioBg (Join-Path $assets "bg-light.jpg") (Join-Path $assets "raw-app-light.png") (Join-Path $outDir "hero-light.png") $false "dsh-nsh · Native Desktop App (Light)"
}
if (Test-Path (Join-Path $assets "raw-devices-dark.png")) {
    Compose-OnStudioBg (Join-Path $assets "bg-dark.jpg") (Join-Path $assets "raw-devices-dark.png") (Join-Path $outDir "devices-dark.png") $true "dsh-nsh · Devices, SSH Hosts, and Mobile Pairing (Dark)"
}
if (Test-Path (Join-Path $assets "raw-features-light.png")) {
    Compose-OnStudioBg (Join-Path $assets "bg-light.jpg") (Join-Path $assets "raw-features-light.png") (Join-Path $outDir "features-light.png") $false "dsh-nsh · Features Hub, Schedules, MCP, and Plugins (Light)"
}
if (Test-Path (Join-Path $assets "raw-tui-dark.json")) {
    $tuiRawDark = Join-Path $assets "raw-tui-dark.png"
    Render-TuiCellJson (Join-Path $assets "raw-tui-dark.json") $tuiRawDark $true
    Compose-OnStudioBg (Join-Path $assets "bg-dark.jpg") $tuiRawDark (Join-Path $outDir "tui-dark.png") $true "dsh-nsh --target tui · Transcript, Split Panel, and Status Line (Dark)"
}
if (Test-Path (Join-Path $assets "raw-tui-light.json")) {
    $tuiRawLight = Join-Path $assets "raw-tui-light.png"
    Render-TuiCellJson (Join-Path $assets "raw-tui-light.json") $tuiRawLight $false
    Compose-OnStudioBg (Join-Path $assets "bg-light.jpg") $tuiRawLight (Join-Path $outDir "tui-light.png") $false "dsh-nsh --target tui · Transcript, Split Panel, and Status Line (Light)"
}
