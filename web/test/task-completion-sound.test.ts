import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
    DEFAULT_TASK_COMPLETION_SOUND_PRESET,
    getTaskCompletionSoundEnabled,
    getTaskCompletionSoundPreset,
    hasTaskCompletionSoundPlayed,
    normalizeTaskCompletionSoundPreset,
    onTaskCompletionSoundChange,
    playTaskCompletionChime,
    resetTaskCompletionSoundStateForTests,
    setTaskCompletionSoundEnabled,
    setTaskCompletionSoundPreset,
    TASK_COMPLETION_CHIME_THROTTLE_MS,
    TASK_COMPLETION_SOUND_ENABLED_KEY,
    TASK_COMPLETION_SOUND_PRESET_KEY,
    TASK_COMPLETION_SOUND_PRESETS,
    triggerSoundForCompletedTask,
    type MinimalAudioContext,
} from "@/lib/task-completion-sound";
import { setActiveUserScope } from "@/lib/user-scope";

function createMemoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
        get length() { return store.size; },
        clear() { store.clear(); },
        getItem(key: string) { return store.get(key) ?? null; },
        key(index: number) { return Array.from(store.keys())[index] ?? null; },
        removeItem(key: string) { store.delete(key); },
        setItem(key: string, value: string) { store.set(key, String(value)); },
    };
}

describe("task-completion-sound preference and Web Audio chime", () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const scheduledNotes: Array<{ freq: number; start: number; stop: number }> = [];

    class FakeAudioContext implements MinimalAudioContext {
        currentTime = 1.0;
        state = "running";
        destination = {};
        closed = false;

        createOscillator() {
            const note = { freq: 0, start: -1, stop: -1 };
            scheduledNotes.push(note);
            return {
                type: "sine" as OscillatorType,
                frequency: {
                    value: 440,
                    setValueAtTime: (val: number) => {
                        note.freq = val;
                    },
                },
                connect: () => {},
                start: (when = 0) => {
                    note.start = when;
                },
                stop: (when = 0) => {
                    note.stop = when;
                },
                onended: null as (() => void) | null,
            };
        }

        createGain() {
            return {
                gain: {
                    value: 0,
                    setValueAtTime: () => {},
                    linearRampToValueAtTime: () => {},
                    exponentialRampToValueAtTime: () => {},
                },
                connect: () => {},
            };
        }

        async close() {
            this.closed = true;
        }
    }

    beforeEach(() => {
        scheduledNotes.length = 0;
        Object.assign(globalThis, {
            window: {
                localStorage: createMemoryStorage(),
                sessionStorage: createMemoryStorage(),
                location: { protocol: "http:" },
                AudioContext: FakeAudioContext,
            },
        });
        setActiveUserScope("workspace-sound");
        resetTaskCompletionSoundStateForTests();
    });

    afterEach(() => {
        resetTaskCompletionSoundStateForTests();
        if (originalWindow === undefined) {
            delete (globalThis as Record<string, unknown>).window;
        } else {
            (globalThis as Record<string, unknown>).window = originalWindow;
        }
    });

    it("defaults to false, persists per workspace, and notifies listeners", () => {
        expect(getTaskCompletionSoundEnabled()).toBe(false);
        let notifications = 0;
        const unsubscribe = onTaskCompletionSoundChange(() => {
            notifications += 1;
        });

        setTaskCompletionSoundEnabled(true);
        expect(getTaskCompletionSoundEnabled()).toBe(true);
        expect(window.localStorage.getItem(`${TASK_COMPLETION_SOUND_ENABLED_KEY}:user:workspace-sound`)).toBe("true");
        expect(notifications).toBe(1);

        setActiveUserScope("workspace-other");
        expect(getTaskCompletionSoundEnabled()).toBe(false);
        expect(notifications).toBe(2);

        unsubscribe();
    });

    it("plays a 2-note chime, throttles within 1500ms, and catches missing AudioContext safely", () => {
        expect(playTaskCompletionChime({ now: 5000 })).toBe(true);
        expect(scheduledNotes).toHaveLength(2);
        expect(scheduledNotes[0]?.freq).toBeCloseTo(587.33, 1);
        expect(scheduledNotes[1]?.freq).toBe(880);

        // Throttled within 1500ms window
        expect(playTaskCompletionChime({ now: 5000 + TASK_COMPLETION_CHIME_THROTTLE_MS - 100 })).toBe(false);
        expect(scheduledNotes).toHaveLength(2);

        // Allowed once 1500ms has elapsed
        expect(playTaskCompletionChime({ now: 5000 + TASK_COMPLETION_CHIME_THROTTLE_MS })).toBe(true);
        expect(scheduledNotes).toHaveLength(4);

        // Missing AudioContext in headless environments returns false without throwing
        delete (window as unknown as Record<string, unknown>).AudioContext;
        expect(playTaskCompletionChime({ force: true })).toBe(false);
    });

    it("triggers task completion sound only when enabled and deduplicates per taskId", () => {
        expect(triggerSoundForCompletedTask("task-101")).toBe(false);
        expect(hasTaskCompletionSoundPlayed("task-101")).toBe(false);
        expect(scheduledNotes).toHaveLength(0);

        setTaskCompletionSoundEnabled(true);
        expect(triggerSoundForCompletedTask("task-101")).toBe(true);
        expect(hasTaskCompletionSoundPlayed("task-101")).toBe(true);
        expect(scheduledNotes).toHaveLength(2);

        // Same taskId never chimes twice even after throttle window
        resetTaskCompletionSoundStateForTests();
        // Re-seed task-101 and verify deduplication
        expect(triggerSoundForCompletedTask("task-101")).toBe(true);
        expect(triggerSoundForCompletedTask("task-101")).toBe(false);
    });

    it("supports 6 distinct completion sound presets, persists per workspace, and falls back safely", () => {
        expect(TASK_COMPLETION_SOUND_PRESETS).toHaveLength(6);
        expect(getTaskCompletionSoundPreset()).toBe(DEFAULT_TASK_COMPLETION_SOUND_PRESET);
        expect(normalizeTaskCompletionSoundPreset("MARIMBA")).toBe("marimba");
        expect(normalizeTaskCompletionSoundPreset("unknown-sound")).toBe("chime");

        const signatures = new Set<string>();
        for (const preset of TASK_COMPLETION_SOUND_PRESETS) {
            scheduledNotes.length = 0;
            expect(playTaskCompletionChime({ force: true, preset: preset.value })).toBe(true);
            expect(scheduledNotes.length).toBeGreaterThanOrEqual(2);
            signatures.add(scheduledNotes.map((n) => `${Math.round(n.freq)}`).join("-"));
        }
        // Every preset produces a distinct pitch signature
        expect(signatures.size).toBe(TASK_COMPLETION_SOUND_PRESETS.length);

        setTaskCompletionSoundPreset("chord");
        expect(getTaskCompletionSoundPreset()).toBe("chord");
        expect(window.localStorage.getItem(`${TASK_COMPLETION_SOUND_PRESET_KEY}:user:workspace-sound`)).toBe("chord");

        // Previewing with force:true must NOT consume the 1.5s throttle window for real task completions.
        setTaskCompletionSoundEnabled(true);
        expect(playTaskCompletionChime({ force: true, preset: "glass", now: 8500 })).toBe(true);
        scheduledNotes.length = 0;
        expect(triggerSoundForCompletedTask("task-chord-1", { now: 9000 })).toBe(true);
        expect(scheduledNotes).toHaveLength(4);

        setActiveUserScope("workspace-other-preset");
        expect(getTaskCompletionSoundPreset()).toBe("chime");
    });
});
