import { describe, expect, it, vi } from "vitest";
import type { TrackedHandState } from "../../types";
import { StringEngine } from "../stringEngine";

function makeHand(
  id: number,
  pinchX: number,
  pinchY: number,
  isPinching: boolean
): TrackedHandState {
  const screen = Array.from({ length: 21 }, () => ({ x: pinchX, y: pinchY }));
  const norm = Array.from({ length: 21 }, () => ({
    x: pinchX / 1280,
    y: pinchY / 720,
    z: 0,
  }));
  return {
    id,
    handedness: id === 0 ? "Left" : "Right",
    landmarksScreen: screen,
    landmarksNorm: norm,
    worldLandmarks: null,
    wristVelPx: { x: 0, y: 0 },
    missedFrames: 0,
    pinchGap: isPinching ? 0.2 : 0.6,
    isPinching,
    pinchMidpoint: { x: pinchX, y: pinchY },
    pluckUnlockAt: 0,
    prevFingertips: {},
    role: { kind: "IDLE" },
    justAcquired: false,
  };
}

describe("StringEngine FSM", () => {
  it("creates a string after 60 ms dwell and locks the still-pinched partner hand", () => {
    const engine = new StringEngine({ scaleId: "ab_major" });
    const h0 = makeHand(0, 350, 360, true);
    const h1 = makeHand(1, 750, 360, true);

    // Frame 1: enter PINCHING_WAITING
    engine.updateHands([h0, h1], 1280, 720, 100);
    expect(h0.role.kind).toBe("PINCHING_WAITING");
    expect(h1.role.kind).toBe("PINCHING_WAITING");
    expect(engine.strings.length).toBe(0);

    // Frame 2: after 70 ms dwell -> PULLING_NEW_STRING draft spawned
    engine.updateHands([h0, h1], 1280, 720, 170);
    expect(h0.role.kind).toBe("PULLING_NEW_STRING");
    expect(h1.role.kind).toBe("PULLING_NEW_STRING");
    expect(engine.strings.length).toBe(1);
    expect(engine.strings[0]!.isDraft).toBe(true);

    // Frame 3: only hand 0 releases -> string anchors, hand 1 enters POST_PULL_LOCKED
    h0.isPinching = false;
    engine.updateHands([h0, h1], 1280, 720, 210);
    expect(engine.strings[0]!.isDraft).toBe(false);
    expect(h0.role.kind).toBe("IDLE");
    expect(h0.pluckUnlockAt).toBe(390); // 210 + 180 ms cooldown
    expect(h1.role.kind).toBe("POST_PULL_LOCKED");

    // Hand 1 staying pinched stays locked (does not immediately re-grab endpoint)
    engine.updateHands([h0, h1], 1280, 720, 260);
    expect(h1.role.kind).toBe("POST_PULL_LOCKED");

    // Once hand 1 releases, it returns to IDLE with cooldown
    h1.isPinching = false;
    engine.updateHands([h0, h1], 1280, 720, 300);
    expect(h1.role.kind).toBe("IDLE");
    expect(h1.pluckUnlockAt).toBe(480);
  });

  it("supports simultaneous dual-endpoint dragging and deletes on collapse", () => {
    const engine = new StringEngine({ scaleId: "ab_major" });
    engine.spawnHarpPreset(1280, 720);
    const s = engine.strings[0]!;
    const ax = s.aNorm.x * 1280;
    const ay = s.aNorm.y * 720;
    const bx = s.bNorm.x * 1280;
    const by = s.bNorm.y * 720;

    const h0 = makeHand(0, ax, ay, true);
    const h1 = makeHand(1, bx, by, true);
    engine.updateHands([h0, h1], 1280, 720, 100);
    expect(s.draggedBy.a).toBe(0);
    expect(s.draggedBy.b).toBe(1);

    // Move endpoints within collapse threshold (< 60 px)
    h0.pinchMidpoint = { x: 640, y: 360 };
    h1.pinchMidpoint = { x: 660, y: 360 };
    engine.updateHands([h0, h1], 1280, 720, 150);

    // Release hand 0 -> string deleted and partner locked
    h0.isPinching = false;
    engine.updateHands([h0, h1], 1280, 720, 190);
    expect(engine.strings.find((item) => item.id === s.id)).toBeUndefined();
    expect(h1.role.kind).toBe("POST_PULL_LOCKED");
  });

  it("preserves normalized anchors across resize and triggers pointer plucks", () => {
    const onPluck = vi.fn();
    const engine = new StringEngine({ callbacks: { onPluck } });
    engine.spawnHarpPreset(1280, 720);
    const firstBefore = { ...engine.strings[0]!.aNorm };

    engine.syncViewport(390, 844);
    expect(engine.strings[0]!.aNorm).toEqual(firstBefore);

    engine.pluckByPointerSegment(
      { x: 195, y: 100 },
      { x: 195, y: 260 },
      0.04,
      "mouse",
      500,
      390,
      844
    );
    expect(onPluck).toHaveBeenCalledTimes(1);
    expect(engine.strings[0]!.waveAmplitude).not.toBe(0);
  });
});
