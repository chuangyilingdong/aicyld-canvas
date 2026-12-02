package editing

import (
	"fmt"
	"math"
	"strings"
)

// SubtitleStyleOptions selects a curated timeline subtitle preset, vertical position, and scale.
type SubtitleStyleOptions struct {
	Preset   string `json:"preset,omitempty"`
	Position string `json:"position,omitempty"`
	Scale    string `json:"scale,omitempty"`
}

// ResolvedSubtitleStyle holds concrete safe style values derived from SubtitleStyleOptions.
type ResolvedSubtitleStyle struct {
	Preset           string
	Position         string
	Scale            string
	FontScale        float64
	StrokeFactor     float64
	BoxAlpha         float64
	ShadowAlpha      float64
	ASSPrimaryColour string
	ASSOutlineColour string
	ASSBackColour    string
	ASSBorderStyle   int
	ASSShadow        float64
	ASSAlignment     int
}

func normalizeSubtitleStyleOptions(opts *SubtitleStyleOptions) *SubtitleStyleOptions {
	if opts == nil {
		return nil
	}
	resolved := ResolveSubtitleStyle(opts)
	return &SubtitleStyleOptions{
		Preset:   resolved.Preset,
		Position: resolved.Position,
		Scale:    resolved.Scale,
	}
}

// ResolveSubtitleStyle normalizes optional subtitle style settings into safe defaults.
func ResolveSubtitleStyle(opts *SubtitleStyleOptions) ResolvedSubtitleStyle {
	preset := "classic-white"
	position := "bottom"
	scale := "md"
	if opts != nil {
		if value := strings.TrimSpace(opts.Preset); value == "classic-white" || value == "cinema-yellow" || value == "dark-box" || value == "warm-orange" || value == "minimal-shadow" {
			preset = value
		}
		if value := strings.TrimSpace(opts.Position); value == "bottom" || value == "center" || value == "top" {
			position = value
		}
		if value := strings.TrimSpace(opts.Scale); value == "sm" || value == "md" || value == "lg" {
			scale = value
		}
	}

	fontScale := 1.0
	switch scale {
	case "sm":
		fontScale = 0.84
	case "lg":
		fontScale = 1.2
	}

	alignment := 2
	switch position {
	case "center":
		alignment = 5
	case "top":
		alignment = 8
	}

	resolved := ResolvedSubtitleStyle{
		Preset:           preset,
		Position:         position,
		Scale:            scale,
		FontScale:        fontScale,
		StrokeFactor:     1.0,
		ASSPrimaryColour: "&H00FFFFFF",
		ASSOutlineColour: "&H00000000",
		ASSBackColour:    "&H00000000",
		ASSBorderStyle:   1,
		ASSAlignment:     alignment,
	}

	switch preset {
	case "cinema-yellow":
		resolved.StrokeFactor = 1.15
		resolved.ASSPrimaryColour = "&H004DD8FF"
		resolved.ASSOutlineColour = "&H00141414"
	case "dark-box":
		resolved.StrokeFactor = 0
		resolved.BoxAlpha = 0.72
		resolved.ASSOutlineColour = "&H48000000"
		resolved.ASSBackColour = "&H48000000"
		resolved.ASSBorderStyle = 3
	case "warm-orange":
		resolved.StrokeFactor = 1.35
		resolved.ASSOutlineColour = "&H000C41C2"
	case "minimal-shadow":
		resolved.StrokeFactor = 0.55
		resolved.ShadowAlpha = 0.75
		resolved.ASSOutlineColour = "&H8C000000"
		resolved.ASSBackColour = "&H40000000"
		resolved.ASSShadow = 2.0
	}
	return resolved
}

func buildLibassForceStyle(width, height int, style *SubtitleStyleOptions) string {
	resolved := ResolveSubtitleStyle(style)
	textSize := math.Min(float64(height)/24, float64(width)/18) * resolved.FontScale
	fontSize := max(1, int(math.Round(textSize*4/3)))
	marginX := max(1, int(math.Round(float64(width)*0.08)))
	marginY := max(1, int(math.Round(float64(height)*0.07)))
	outline := 0.0
	if resolved.StrokeFactor > 0 {
		outline = max(1, (textSize/24)*resolved.StrokeFactor)
	} else if resolved.ASSBorderStyle == 3 {
		outline = max(4, textSize*0.24)
	}
	return fmt.Sprintf(
		"PlayResX=%d,PlayResY=%d,FontSize=%d,MarginL=%d,MarginR=%d,MarginV=%d,PrimaryColour=%s,OutlineColour=%s,BackColour=%s,BorderStyle=%d,Outline=%.2f,Shadow=%.1f,Alignment=%d,WrapStyle=0",
		width,
		height,
		fontSize,
		marginX,
		marginX,
		marginY,
		resolved.ASSPrimaryColour,
		resolved.ASSOutlineColour,
		resolved.ASSBackColour,
		resolved.ASSBorderStyle,
		outline,
		resolved.ASSShadow,
		resolved.ASSAlignment,
	)
}
