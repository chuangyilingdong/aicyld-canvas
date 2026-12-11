import { describe, expect, test } from "bun:test";

import {
    filterAssistantSlashSkills,
    findAssistantSlashSkillTrigger,
    stripAssistantSlashTrigger,
} from "@/pages/canvas/canvas-assistant-slash-skill";
import type { Skill } from "@/services/api/skills";

describe("assistant slash skill trigger", () => {
    const skills: Skill[] = [
        { skillId: "drama-precheck", skillName: "微短剧过审预检", description: "红果上线前合规体检", versionId: "v1", contentHash: "a".repeat(64), version: "1.0.0", status: 1, isAdded: true },
        { skillId: "viral-clone", skillName: "爆款视频复刻", description: "拆解钩子复刻节奏", versionId: "v2", contentHash: "b".repeat(64), version: "1.0.0", status: 1, isAdded: true },
    ] as Skill[];

    test("fires only at start or after whitespace and ignores URLs and paths", () => {
        expect(findAssistantSlashSkillTrigger("/", 1)).toEqual({ start: 0, end: 1, query: "" });
        expect(findAssistantSlashSkillTrigger("帮我检查 /预检", 8)).toEqual({ start: 5, end: 8, query: "预检" });
        expect(findAssistantSlashSkillTrigger("https://example.com/a", 21)).toBeNull();
        expect(findAssistantSlashSkillTrigger("dir/file", 8)).toBeNull();
    });

    test("filters skills and strips slash trigger cleanly", () => {
        expect(filterAssistantSlashSkills(skills, "红果").map((s) => s.skillId)).toEqual(["drama-precheck"]);
        const stripped = stripAssistantSlashTrigger("帮我检查 /预检 这条片子", { start: 5, end: 8 });
        expect(stripped.nextValue).toBe("帮我检查 这条片子");
        expect(stripped.cursor).toBe(5);
    });
});
