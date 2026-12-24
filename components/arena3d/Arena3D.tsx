"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { FighterHandle } from "../Fighter";
import { ArenaScene } from "./ArenaScene";
import type { ArenaLayout } from "./layout";

interface Arena3DProps {
  /** Same handle the 2D fighter fills, so the game never knows the renderer. */
  playerRef: RefObject<FighterHandle | null>;
  rivalRef: RefObject<FighterHandle | null>;
  layoutRef: RefObject<ArenaLayout | null>;
  running: boolean;
  rival: boolean;
  onUnavailable: () => void;
}

export default function Arena3D({
  playerRef,
  rivalRef,
  layoutRef,
  running,
  rival,
  onUnavailable,
}: Arena3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const runningRef = useRef(running);
  const failRef = useRef(onUnavailable);
  const [ready, setReady] = useState(false);
  runningRef.current = running;
  failRef.current = onUnavailable;

  // Layout effect: the refs are released before a 2D fighter claims them.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: ArenaScene;
    try {
      scene = new ArenaScene({
        canvas,
        layout: () => layoutRef.current,
        running: () => runningRef.current,
        onLost: () => failRef.current(),
      });
    } catch {
      failRef.current();
      return;
    }
    sceneRef.current = scene;
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __arena?: ArenaScene }).__arena = scene;
    }
    let live = true;
    const player: FighterHandle = {
      jab: () => scene.player?.jab(),
      heavy: (kind) => scene.player?.heavy(kind),
      hurt: () => scene.player?.hurt(),
      reset: () => scene.player?.reset(),
    };
    const opponent: FighterHandle = {
      jab: () => scene.rival?.jab(),
      heavy: (kind) => scene.rival?.heavy(kind),
      hurt: () => scene.rival?.hurt(),
      reset: () => scene.rival?.reset(),
    };
    playerRef.current = player;
    rivalRef.current = opponent;
    scene
      .load()
      .then(() => live && setReady(true))
      .catch(() => live && failRef.current());
    return () => {
      live = false;
      if (playerRef.current === player) playerRef.current = null;
      if (rivalRef.current === opponent) rivalRef.current = null;
      sceneRef.current = null;
      scene.dispose();
    };
  }, [layoutRef, playerRef, rivalRef]);

  useEffect(() => {
    sceneRef.current?.setRival(rival);
  }, [rival]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`arena3d ${ready ? "is-ready" : ""}`}
        aria-hidden="true"
      />
      {!ready && <span className="arena3d-loading">preparing 3d view</span>}
    </>
  );
}
