import { useAtomSet } from "@effect/atom-react";
import { Cause, Effect, Exit } from "effect";
import { Atom } from "effect/reactivity";
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { PovFrame } from "@/generated/soulfire/pov_pb";
import { PovAudioPlayer } from "@/lib/pov-audio-player";
import type { PovSession } from "@/lib/pov-session";

export type PovAudio = ReturnType<typeof usePovAudio>;

export function usePovAudio(sessionRef: RefObject<PovSession | null>) {
  const { t } = useTranslation("instance");
  const playerRef = useRef<PovAudioPlayer | null>(null);
  const generation = useRef(0);
  // Each player starts its own audio, so muting one never stops another.
  const startAtom = useMemo(
    () =>
      Atom.fn(
        (options: {
          readonly volume: number;
          readonly onError: (error: Error) => void;
          readonly onExit: (exit: Exit.Exit<PovAudioPlayer, Error>) => void;
        }) =>
          PovAudioPlayer.start(options.volume, options.onError).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                options.onExit(exit);
              }),
            ),
          ),
      ),
    [],
  );
  const setStartAudio = useAtomSet(startAtom);
  const supportedRef = useRef<boolean | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [starting, setStarting] = useState(false);
  const [volume, setVolume] = useState(80);

  const mute = useCallback(() => {
    generation.current++;
    setStartAudio(Atom.Interrupt);
    playerRef.current?.close();
    playerRef.current = null;
    setEnabled(false);
    setStarting(false);
    sessionRef.current?.audio(false);
  }, [setStartAudio, sessionRef]);

  // A new stream may come from a server without audio support.
  const reset = useCallback(() => {
    playerRef.current?.reset();
    supportedRef.current = null;
    setSupported(null);
  }, []);

  const accept = useCallback(
    (frame: PovFrame) => {
      if (supportedRef.current === null) {
        const next = frame.audioEnabled !== undefined;
        supportedRef.current = next;
        setSupported(next);
      }
      if (frame.audioError && playerRef.current) {
        mute();
        toast.error(frame.audioError);
      }
      playerRef.current?.accept(frame.audio);
    },
    [mute],
  );

  // The audio button's click handler calls this. The start atom runs during
  // that click, so the AudioContext may resume.
  function toggle() {
    if (playerRef.current || starting) {
      mute();
      return;
    }
    const current = ++generation.current;
    setStarting(true);
    setStartAudio({
      volume: volume / 100,
      onError: (reason) => {
        if (current !== generation.current) return;
        mute();
        toast.error(reason.message);
      },
      onExit: (exit) => {
        started(current, exit);
      },
    });
  }

  function started(current: number, exit: Exit.Exit<PovAudioPlayer, Error>) {
    if (current !== generation.current) {
      if (Exit.isSuccess(exit)) exit.value.close();
      return;
    }
    setStarting(false);
    if (Exit.isFailure(exit)) {
      if (Cause.hasInterruptsOnly(exit.cause)) return;
      const error = Cause.squash(exit.cause);
      toast.error(
        error instanceof Error
          ? error.message
          : t("instance:bots.pov.audioError"),
      );
      return;
    }
    if (!sessionRef.current) {
      exit.value.close();
      return;
    }
    playerRef.current = exit.value;
    setEnabled(true);
    sessionRef.current.audio(true);
  }

  function changeVolume(next: number) {
    setVolume(next);
    playerRef.current?.volume(next / 100);
  }

  return {
    supported,
    enabled,
    starting,
    volume,
    changeVolume,
    toggle,
    mute,
    reset,
    accept,
  };
}
