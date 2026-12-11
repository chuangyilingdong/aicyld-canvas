import { beforeEach, describe, expect, test } from "bun:test";

import {
    COLOR_GRADE_PRESETS,
    clearLiveColorGradePreview,
    colorGradeCssFilter,
    DEFAULT_COLOR_GRADE,
    isNeutralColorGrade,
    sameColorGrade,
    setLiveColorGradePreview,
} from "@/lib/canvas/canvas-color-grade";

beforeEach(() => {
    clearLiveColorGradePreview();
});

describe("color grade presets and live preview helpers", () => {
    test("presets keep original neutral and non-original grades distinct", () => {
        const original = COLOR_GRADE_PRESETS.find((preset) => preset.id === "original");
        expect(original).toBeDefined();
        expect(isNeutralColorGrade(original!.grade)).toBe(true);
        expect(sameColorGrade(original!.grade, DEFAULT_COLOR_GRADE)).toBe(true);

        const mono = COLOR_GRADE_PRESETS.find((preset) => preset.id === "mono");
        expect(mono).toBeDefined();
        expect(isNeutralColorGrade(mono!.grade)).toBe(false);
        expect(colorGradeCssFilter(mono!.grade)).toContain("saturate(0%)");

        // Live preview helper cleans up cleanly without throwing outside React
        setLiveColorGradePreview("node-a", mono!.grade);
        clearLiveColorGradePreview("node-other");
        clearLiveColorGradePreview("node-a");
    });

    test("colorGradeCssFilter formats exposure, contrast, saturation and temperature", () => {
        const filter = colorGradeCssFilter({
            brightness: 120,
            contrast: 110,
            saturate: 75,
            hueRotate: -12,
        });
        expect(filter).toContain("brightness(120%)");
        expect(filter).toContain("contrast(110%)");
        expect(filter).toContain("saturate(75%)");
        expect(filter).toContain("hue-rotate(-12deg)");
    });
});
