# Render a 1024×1024 launcher-icon PNG for Amigo's PayRoll using GDI+.
#
# Why this script:
#   flutter_launcher_icons takes a single 1024-square PNG and slices
#   it into every Android density + iOS size. We don't have ImageMagick
#   or Inkscape on the build machine, but PowerShell + System.Drawing
#   ships with Windows and can do the whole render natively — rounded
#   rectangle clip, linear gradient fill, custom text, anti-aliased.
#
# Design:
#   • Rounded-square indigo gradient body (slate-900 deep → indigo-500
#     mid → indigo-300 light) to match the brand bar on /dashboard.
#   • Bold white ₹ glyph centered, weight 900, 33%-safe-zone padded so
#     the Android adaptive icon mask doesn't clip it.
#   • Small emerald check badge in the bottom-right corner — the
#     "attendance + payroll done" signal that visually distinguishes
#     us from generic finance / wallet apps.
#
# Run:  pwsh .\generate-icon.ps1   (output: assets/icon/app_icon.png
#                                            + assets/icon/app_icon_foreground.png)

Add-Type -AssemblyName System.Drawing

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$Size = 1024

function New-LauncherIcon {
    param(
        [int]$Width,
        [int]$Height,
        [bool]$WithBackground,    # adaptive foreground gets no bg
        [string]$OutPath
    )

    $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode      = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode  = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode    = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.TextRenderingHint  = [System.Drawing.Text.TextRenderingHint]::AntiAlias
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    # Transparent base
    $g.Clear([System.Drawing.Color]::Transparent)

    if ($WithBackground) {
        # Rounded-square background path. Corner radius = 22% of width
        # matches the iOS / web favicon proportions and reads as
        # "modern app icon" on Android's circular mask too.
        $radius = [int]($Width * 0.22)
        $rect = New-Object System.Drawing.Rectangle 0, 0, $Width, $Height
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $path.AddArc($rect.X,                 $rect.Y,                 $radius * 2, $radius * 2, 180, 90)
        $path.AddArc($rect.Right - $radius*2, $rect.Y,                 $radius * 2, $radius * 2, 270, 90)
        $path.AddArc($rect.Right - $radius*2, $rect.Bottom - $radius*2,$radius * 2, $radius * 2, 0,   90)
        $path.AddArc($rect.X,                 $rect.Bottom - $radius*2,$radius * 2, $radius * 2, 90,  90)
        $path.CloseFigure()

        # Indigo gradient — slate-900 → indigo-600 → indigo-400 from
        # top-left to bottom-right, mimicking the gradient bar in the
        # web app shell header.
        $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            (New-Object System.Drawing.PointF 0, 0),
            (New-Object System.Drawing.PointF $Width, $Height),
            [System.Drawing.Color]::FromArgb(255, 79, 70, 229),    # indigo-600
            [System.Drawing.Color]::FromArgb(255, 129, 140, 248)   # indigo-400
        )
        $blend = New-Object System.Drawing.Drawing2D.ColorBlend(3)
        $blend.Colors = @(
            [System.Drawing.Color]::FromArgb(255, 67, 56, 202),    # indigo-700 (deep top-left)
            [System.Drawing.Color]::FromArgb(255, 99, 102, 241),   # indigo-500 (vivid mid)
            [System.Drawing.Color]::FromArgb(255, 165, 180, 252)   # indigo-300 (light bottom-right)
        )
        $blend.Positions = @([float]0.0, [float]0.55, [float]1.0)
        $brush.InterpolationColors = $blend
        $g.FillPath($brush, $path)
        $brush.Dispose()

        # Subtle top sheen — a half-height white-with-alpha rect over
        # the top half. Gives the body a tactile "glass" feel without
        # being kitschy.
        $sheenRect = New-Object System.Drawing.Rectangle 0, 0, $Width, [int]($Height * 0.50)
        $sheenPath = New-Object System.Drawing.Drawing2D.GraphicsPath
        $sheenPath.AddArc($rect.X,                 $rect.Y,                 $radius * 2, $radius * 2, 180, 90)
        $sheenPath.AddArc($rect.Right - $radius*2, $rect.Y,                 $radius * 2, $radius * 2, 270, 90)
        $sheenPath.AddLine($rect.Right, $sheenRect.Bottom, $rect.X, $sheenRect.Bottom)
        $sheenPath.CloseFigure()
        $sheenBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            (New-Object System.Drawing.PointF 0, 0),
            (New-Object System.Drawing.PointF 0, $sheenRect.Bottom),
            [System.Drawing.Color]::FromArgb(70, 255, 255, 255),
            [System.Drawing.Color]::FromArgb(0,  255, 255, 255)
        )
        $g.FillPath($sheenBrush, $sheenPath)
        $sheenBrush.Dispose()
        $sheenPath.Dispose()
        $path.Dispose()
    }

    # Bold ₹ glyph. We try Segoe UI Symbol first because every Windows
    # box has it and it carries U+20B9; the fallback list covers Linux
    # / macOS / older Windows. Size = 62% of the box so it reads at any
    # density and survives the Android adaptive-icon ~16% inset.
    $glyph = [char]0x20B9   # ₹
    $fontFamilies = @("Segoe UI Symbol", "Arial Unicode MS", "Arial", "Segoe UI")
    $font = $null
    foreach ($fam in $fontFamilies) {
        try {
            $font = New-Object System.Drawing.Font($fam, ($Size * 0.46), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
            break
        } catch {}
    }
    if (-not $font) {
        $font = New-Object System.Drawing.Font([System.Drawing.FontFamily]::GenericSansSerif, ($Size * 0.46), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    }

    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment     = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    $glyphBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    # Slight downward nudge so the visual centre matches the optical
    # centre of the ₹ glyph (the descender stroke pulls it down a few
    # %). 2% looks right.
    $glyphRect = New-Object System.Drawing.RectangleF 0, ($Height * 0.02), $Width, $Height
    $g.DrawString([string]$glyph, $font, $glyphBrush, $glyphRect, $sf)
    $glyphBrush.Dispose()
    $font.Dispose()

    # Tiny emerald check badge at bottom-right. Visually anchors the
    # icon as "payroll + attendance done" — distinguishes us from
    # generic wallet / banking apps.
    if ($WithBackground) {
        $badgeR  = [int]($Width * 0.13)
        $badgeX  = $Width  - $badgeR * 2 - [int]($Width * 0.06)
        $badgeY  = $Height - $badgeR * 2 - [int]($Height * 0.06)
        # Soft white ring for separation
        $ringBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 255, 255, 255))
        $g.FillEllipse($ringBrush, $badgeX - 6, $badgeY - 6, $badgeR * 2 + 12, $badgeR * 2 + 12)
        $ringBrush.Dispose()
        # Emerald fill (Tailwind emerald-500)
        $emeraldBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 16, 185, 129))
        $g.FillEllipse($emeraldBrush, $badgeX, $badgeY, $badgeR * 2, $badgeR * 2)
        $emeraldBrush.Dispose()
        # White check mark inside
        $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White, [single]($Width * 0.025))
        $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $pen.EndCap   = [System.Drawing.Drawing2D.LineCap]::Round
        $cx = $badgeX + $badgeR
        $cy = $badgeY + $badgeR
        $g.DrawLines($pen, @(
            (New-Object System.Drawing.PointF ($cx - $badgeR * 0.45), $cy),
            (New-Object System.Drawing.PointF ($cx - $badgeR * 0.10), ($cy + $badgeR * 0.35)),
            (New-Object System.Drawing.PointF ($cx + $badgeR * 0.50), ($cy - $badgeR * 0.40))
        ))
        $pen.Dispose()
    }

    $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
    Write-Host "wrote $OutPath ($Width × $Height)"
}

$AssetsDir = Join-Path $ScriptDir "assets\icon"
if (-not (Test-Path $AssetsDir)) {
    New-Item -ItemType Directory -Path $AssetsDir | Out-Null
}

# Full app icon — gradient bg + glyph + badge. Used for iOS and the
# Android legacy mipmap fallbacks.
New-LauncherIcon -Width $Size -Height $Size -WithBackground $true `
    -OutPath (Join-Path $AssetsDir "app_icon.png")

# Foreground-only — used for the adaptive icon foreground layer. The
# adaptive background is a solid indigo from colors.xml so we shouldn't
# duplicate it here, and the badge moves slightly inward to survive
# the ~16% inset that the adaptive mask applies.
New-LauncherIcon -Width $Size -Height $Size -WithBackground $false `
    -OutPath (Join-Path $AssetsDir "app_icon_foreground.png")
