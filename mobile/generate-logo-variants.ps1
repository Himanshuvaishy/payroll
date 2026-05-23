# Generate four distinct logo design candidates for Amigo's PayRoll.
# Each is a 1024×1024 PNG saved under assets/icon/variants/ so we can
# host the set on the droplet for the team to vote on.
#
# Variants:
#   A. Classic Indigo  — indigo gradient + bold ₹ + emerald check badge
#                        (current production logo)
#   B. Mono Indigo     — same indigo gradient + ₹ only, no badge —
#                        cleaner / more minimal
#   C. Emerald Cash    — emerald gradient body + ₹ + small indigo dot —
#                        money-first feel
#   D. Charcoal Pro    — slate-900→slate-700 gradient + golden ₹ —
#                        premium / financial-services vibe
#
# Run: pwsh .\generate-logo-variants.ps1

Add-Type -AssemblyName System.Drawing

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$OutDir    = Join-Path $ScriptDir 'assets\icon\variants'
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

$Size = 1024

function RoundedSquarePath {
    param([int]$Width, [int]$Height, [int]$Radius)
    $rect = New-Object System.Drawing.Rectangle 0, 0, $Width, $Height
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddArc($rect.X,                  $rect.Y,                   $Radius*2, $Radius*2, 180, 90)
    $path.AddArc($rect.Right - $Radius*2,  $rect.Y,                   $Radius*2, $Radius*2, 270, 90)
    $path.AddArc($rect.Right - $Radius*2,  $rect.Bottom - $Radius*2,  $Radius*2, $Radius*2, 0,   90)
    $path.AddArc($rect.X,                  $rect.Bottom - $Radius*2,  $Radius*2, $Radius*2, 90,  90)
    $path.CloseFigure()
    return ,$path
}

function NewBitmap {
    param([int]$W, [int]$H)
    $bmp = New-Object System.Drawing.Bitmap($W, $H)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode      = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode  = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode    = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.TextRenderingHint  = [System.Drawing.Text.TextRenderingHint]::AntiAlias
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    return $bmp, $g
}

function PickFont {
    param([single]$SizePx, [System.Drawing.FontStyle]$Style)
    foreach ($fam in @('Segoe UI Symbol', 'Arial Unicode MS', 'Noto Sans', 'Arial', 'Segoe UI')) {
        try { return New-Object System.Drawing.Font($fam, $SizePx, $Style, [System.Drawing.GraphicsUnit]::Pixel) } catch {}
    }
    return New-Object System.Drawing.Font([System.Drawing.FontFamily]::GenericSansSerif, $SizePx, $Style, [System.Drawing.GraphicsUnit]::Pixel)
}

function DrawGradientBody {
    param(
        $Graphics, $Path, $W, $H,
        [System.Drawing.Color[]]$Colors,
        [single[]]$Positions
    )
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF 0, 0),
        (New-Object System.Drawing.PointF $W, $H),
        $Colors[0], $Colors[-1]
    )
    $blend = New-Object System.Drawing.Drawing2D.ColorBlend($Colors.Length)
    $blend.Colors = $Colors
    $blend.Positions = $Positions
    $brush.InterpolationColors = $blend
    $Graphics.FillPath($brush, $Path)
    $brush.Dispose()
}

function DrawTopSheen {
    param($Graphics, $W, $H, $Radius)
    $rect = New-Object System.Drawing.Rectangle 0, 0, $W, $H
    $sheenH = [int]($H * 0.50)
    $sp = New-Object System.Drawing.Drawing2D.GraphicsPath
    $sp.AddArc($rect.X,                  $rect.Y, $Radius*2, $Radius*2, 180, 90)
    $sp.AddArc($rect.Right - $Radius*2,  $rect.Y, $Radius*2, $Radius*2, 270, 90)
    $sp.AddLine($rect.Right, $sheenH, $rect.X, $sheenH)
    $sp.CloseFigure()
    $sb = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF 0, 0),
        (New-Object System.Drawing.PointF 0, $sheenH),
        [System.Drawing.Color]::FromArgb(70, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(0,  255, 255, 255)
    )
    $Graphics.FillPath($sb, $sp)
    $sb.Dispose(); $sp.Dispose()
}

function DrawCenteredGlyph {
    param($Graphics, $W, $H, [string]$Glyph, [System.Drawing.Color]$Color, [single]$ScaleOfWidth, [single]$YNudge)
    $font = PickFont -SizePx ($W * $ScaleOfWidth) -Style ([System.Drawing.FontStyle]::Bold)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment     = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $br = New-Object System.Drawing.SolidBrush ($Color)
    $r  = New-Object System.Drawing.RectangleF 0, ($H * $YNudge), $W, $H
    $Graphics.DrawString($Glyph, $font, $br, $r, $sf)
    $br.Dispose(); $font.Dispose()
}

function DrawCheckBadge {
    param($Graphics, $W, $H, [System.Drawing.Color]$Fill, [System.Drawing.Color]$Ring, [System.Drawing.Color]$Tick)
    $r = [int]($W * 0.13)
    $x = $W - $r * 2 - [int]($W * 0.06)
    $y = $H - $r * 2 - [int]($H * 0.06)
    $rb = New-Object System.Drawing.SolidBrush ($Ring)
    $Graphics.FillEllipse($rb, $x - 6, $y - 6, $r * 2 + 12, $r * 2 + 12); $rb.Dispose()
    $fb = New-Object System.Drawing.SolidBrush ($Fill)
    $Graphics.FillEllipse($fb, $x, $y, $r * 2, $r * 2); $fb.Dispose()
    $pen = New-Object System.Drawing.Pen ($Tick, [single]($W * 0.025))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap   = [System.Drawing.Drawing2D.LineCap]::Round
    $cx = $x + $r; $cy = $y + $r
    $Graphics.DrawLines($pen, @(
        (New-Object System.Drawing.PointF ($cx - $r * 0.45), $cy),
        (New-Object System.Drawing.PointF ($cx - $r * 0.10), ($cy + $r * 0.35)),
        (New-Object System.Drawing.PointF ($cx + $r * 0.50), ($cy - $r * 0.40))
    ))
    $pen.Dispose()
}

function DrawDotAccent {
    param($Graphics, $W, $H, [System.Drawing.Color]$Color)
    $r = [int]($W * 0.06)
    $x = $W - $r * 2 - [int]($W * 0.10)
    $y = $H - $r * 2 - [int]($H * 0.10)
    $br = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $Graphics.FillEllipse($br, $x - 4, $y - 4, $r * 2 + 8, $r * 2 + 8); $br.Dispose()
    $br2 = New-Object System.Drawing.SolidBrush ($Color)
    $Graphics.FillEllipse($br2, $x, $y, $r * 2, $r * 2); $br2.Dispose()
}

# ─── Variant A: Classic Indigo (badged) ───────────────────────────
function VariantA {
    param([string]$Out)
    $bmp, $g = NewBitmap $Size $Size
    $r = [int]($Size * 0.22)
    $p = RoundedSquarePath $Size $Size $r
    DrawGradientBody $g $p $Size $Size `
        @(
            [System.Drawing.Color]::FromArgb(255, 67, 56, 202),   # indigo-700
            [System.Drawing.Color]::FromArgb(255, 99, 102, 241),  # indigo-500
            [System.Drawing.Color]::FromArgb(255, 165, 180, 252)  # indigo-300
        ) @([float]0.0, [float]0.55, [float]1.0)
    DrawTopSheen $g $Size $Size $r
    DrawCenteredGlyph $g $Size $Size ([char]0x20B9) ([System.Drawing.Color]::White) 0.46 0.02
    DrawCheckBadge $g $Size $Size `
        ([System.Drawing.Color]::FromArgb(255, 16, 185, 129)) `
        ([System.Drawing.Color]::White) `
        ([System.Drawing.Color]::White)
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Host "→ A Classic Indigo: $Out"
}

# ─── Variant B: Mono Indigo (no badge) — cleaner / minimal ────────
function VariantB {
    param([string]$Out)
    $bmp, $g = NewBitmap $Size $Size
    $r = [int]($Size * 0.22)
    $p = RoundedSquarePath $Size $Size $r
    DrawGradientBody $g $p $Size $Size `
        @(
            [System.Drawing.Color]::FromArgb(255, 49, 46, 129),   # indigo-900 deep
            [System.Drawing.Color]::FromArgb(255, 79, 70, 229),   # indigo-600
            [System.Drawing.Color]::FromArgb(255, 129, 140, 248)  # indigo-400
        ) @([float]0.0, [float]0.55, [float]1.0)
    DrawTopSheen $g $Size $Size $r
    # Larger ₹ since there's no badge competing for space.
    DrawCenteredGlyph $g $Size $Size ([char]0x20B9) ([System.Drawing.Color]::White) 0.55 0.04
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Host "→ B Mono Indigo:    $Out"
}

# ─── Variant C: Emerald Cash — money-first ────────────────────────
function VariantC {
    param([string]$Out)
    $bmp, $g = NewBitmap $Size $Size
    $r = [int]($Size * 0.22)
    $p = RoundedSquarePath $Size $Size $r
    DrawGradientBody $g $p $Size $Size `
        @(
            [System.Drawing.Color]::FromArgb(255, 6, 78, 59),     # emerald-900
            [System.Drawing.Color]::FromArgb(255, 5, 150, 105),   # emerald-600
            [System.Drawing.Color]::FromArgb(255, 110, 231, 183)  # emerald-300
        ) @([float]0.0, [float]0.55, [float]1.0)
    DrawTopSheen $g $Size $Size $r
    DrawCenteredGlyph $g $Size $Size ([char]0x20B9) ([System.Drawing.Color]::White) 0.46 0.02
    # Small indigo dot accent (no check) — quieter affordance
    DrawDotAccent $g $Size $Size ([System.Drawing.Color]::FromArgb(255, 99, 102, 241))
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Host "→ C Emerald Cash:   $Out"
}

# ─── Variant D: Charcoal Pro — premium / financial vibe ───────────
function VariantD {
    param([string]$Out)
    $bmp, $g = NewBitmap $Size $Size
    $r = [int]($Size * 0.22)
    $p = RoundedSquarePath $Size $Size $r
    DrawGradientBody $g $p $Size $Size `
        @(
            [System.Drawing.Color]::FromArgb(255, 15, 23, 42),    # slate-900
            [System.Drawing.Color]::FromArgb(255, 30, 41, 59),    # slate-800
            [System.Drawing.Color]::FromArgb(255, 51, 65, 85)     # slate-700
        ) @([float]0.0, [float]0.55, [float]1.0)
    DrawTopSheen $g $Size $Size $r
    # Golden ₹ — amber-400 (#FBBF24)
    DrawCenteredGlyph $g $Size $Size ([char]0x20B9) ([System.Drawing.Color]::FromArgb(255, 251, 191, 36)) 0.50 0.03
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Host "→ D Charcoal Pro:   $Out"
}

VariantA (Join-Path $OutDir 'A_classic_indigo.png')
VariantB (Join-Path $OutDir 'B_mono_indigo.png')
VariantC (Join-Path $OutDir 'C_emerald_cash.png')
VariantD (Join-Path $OutDir 'D_charcoal_pro.png')

Write-Host ""
Write-Host "All 4 variants written to $OutDir"
