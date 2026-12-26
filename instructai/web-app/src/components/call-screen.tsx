"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { PillButton } from '@/src/components/pill-button';
import type { VerdictCode } from '@/src/utils/verdict';

// What to tell the person when the backend ends a call.
const ENDED_NOTICE: Record<string, string> = {
  time_up: "That's the three-minute limit for one call.",
  busy: "ARIA is helping other people right now. Please try again in a few minutes.",
  already_on_call: "Someone on your internet connection is already talking to ARIA. Please try again when they finish.",
  hourly_limit: "That's all the calls for now. Please try again in an hour.",
};
const UNAVAILABLE_NOTICE = "ARIA can't talk right now. Please try again later.";
// The server sleeps when nobody is using it and can take a minute to wake.
const CONNECT_TIMEOUT_MS = 75000;

type CallScreenProps = {
  verdict?: VerdictCode;
  // Called when the call is over, with a message if it wasn't the person's choice.
  onEnd: (notice?: string) => void;
  label?: string;
  onComplete?: () => Promise<void>;
};

export function CallScreen({ verdict, onEnd, label, onComplete }: CallScreenProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  // Added state to track if the camera has been permitted and started
  const [isCameraStarted, setIsCameraStarted] = useState(false);
  const [status, setStatus] = useState<"Waiting for Camera" | "Connecting..." | "AI Online" | "Error" | "Disconnected">("Waiting for Camera");
  const [isCompleting, setIsCompleting] = useState(false);
  const [hasCamera, setHasCamera] = useState(true);
  const [isPaused, setIsPaused] = useState(false);
  const isPausedRef = useRef(isPaused);

  // Conversation transcript + ARIA's current spoken message
  type ChatMessage = { role: "tech" | "aria"; text: string };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentAriaMessage, setCurrentAriaMessage] = useState<string>("");
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  // Push-to-talk: mic audio is only streamed while the person holds the button
  const [isHolding, setIsHolding] = useState(false);
  const isHoldingRef = useRef(isHolding);

  const [frameNotice, setFrameNotice] = useState<string | null>(null);
  const frameNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    isHoldingRef.current = isHolding;
  }, [isHolding]);

  // Auto-scroll the transcript to the newest message
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const OUTPUT_SAMPLE_RATE = 24000;
  const nextPlaybackTimeRef = useRef(0);
  const scheduledSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micSampleRateRef = useRef(16000);

  // Refs for cleanup
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const intervalIdRef = useRef<NodeJS.Timeout | null>(null);
  const frameCaptureLockHeldRef = useRef(false);
  const frameCaptureLockWaitersRef = useRef<Array<() => void>>([]);
  const verifyInFlightRef = useRef(false);
  const startInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const hasEndedRef = useRef(false);
  // Lets the backend recognise this page when it reconnects.
  const [clientId] = useState(() => Math.random().toString(36).slice(2) + Date.now().toString(36));

  const releaseMedia = useCallback(() => {
    if (intervalIdRef.current) clearInterval(intervalIdRef.current);
    workletNodeRef.current?.disconnect();
    sourceRef.current?.disconnect();
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') audioCtxRef.current.close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const [isStarting, setIsStarting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // The function is now triggered manually by the button, not automatically
  const startCameraAndAudio = async () => {
    if (startInFlightRef.current) return;
    startInFlightRef.current = true;
    setIsStarting(true);
    setConnectionError(null);
    releaseMedia();
    try {
      let audioResumePromise: Promise<void> | undefined;
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const audioCtx = new AudioContextClass();
        audioCtxRef.current = audioCtx;
        micSampleRateRef.current = audioCtx.sampleRate;
        nextPlaybackTimeRef.current = audioCtx.currentTime;
        audioResumePromise = audioCtx.resume();
      }

      // --- THE SAFARI AUDIO UNLOCKER ---
      // This is a microscopic, completely silent WAV file.
      // Playing it immediately on tap permanently unlocks Safari's speaker access.
      const silentWav = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
      const unlockAudio = new Audio(silentWav);
      unlockAudio.play().catch(e => console.log("Silent unlock failed:", e));
      // ---------------------------------

      setStatus("Connecting...");

      const wsBase = process.env.NEXT_PUBLIC_BACKEND_WS_URL;
      if (!wsBase) {
        console.error("NEXT_PUBLIC_BACKEND_WS_URL is not configured");
        onEnd(UNAVAILABLE_NOTICE);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        onEnd("This browser can't make the call. Please open this page in Chrome or Safari.");
        return;
      }

      const audio = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio,
        });
      } catch {
        // Without a camera, ARIA can still help by voice.
        stream = await navigator.mediaDevices.getUserMedia({ audio });
      }
      // The person may have gone back while the browser was asking.
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const withCamera = stream.getVideoTracks().length > 0;
      setHasCamera(withCamera);

      streamRef.current = stream;

      if (audioResumePromise) {
        await audioResumePromise;
      }

      setIsCameraStarted(true);

      const wsQuery = new URLSearchParams({ client_id: clientId });
      if (verdict) wsQuery.set('verdict', verdict);
      const wsSeparator = wsBase.includes("?") ? "&" : "?";
      const existingWs = wsRef.current;
      if (
        existingWs &&
        (existingWs.readyState === WebSocket.CONNECTING ||
          existingWs.readyState === WebSocket.OPEN)
      ) {
        existingWs.close();
      }
      const ws = new WebSocket(`${wsBase}${wsSeparator}${wsQuery.toString()}`);
      wsRef.current = ws;
      const connectTimer = setTimeout(() => ws.close(), CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        clearTimeout(connectTimer);
        if (wsRef.current !== ws) return;
        setStatus("AI Online");

        // Set up audio capture using AudioContext and AudioWorklet
        const setupAudioWorklet = async () => {
            const audioCtx = audioCtxRef.current;
            if (!audioCtx) return;

            const source = audioCtx.createMediaStreamSource(stream);
            sourceRef.current = source;

            await audioCtx.audioWorklet.addModule('/audio-processor.js');
            const workletNode = new AudioWorkletNode(audioCtx, 'audio-processor');
            workletNodeRef.current = workletNode;

            const silentSink = audioCtx.createGain();
            silentSink.gain.value = 0;

            source.connect(workletNode);
            workletNode.connect(silentSink);
            silentSink.connect(audioCtx.destination);

            workletNode.port.onmessage = (event) => {
              if (isPausedRef.current) return;
              // Push-to-talk: only stream mic audio while the person holds the button
              if (!isHoldingRef.current) return;
              if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                const inputData = event.data as Float32Array;
                const pcmData = new Int16Array(inputData.length);
                for (let i = 0; i < inputData.length; i++) {
                  const s = Math.max(-1, Math.min(1, inputData[i]));
                  pcmData[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
                }
                const buffer = new Uint8Array(pcmData.buffer);
                let binary = '';
                for (let i = 0; i < buffer.byteLength; i++) {
                  binary += String.fromCharCode(buffer[i]);
                }
                const base64Audio = window.btoa(binary);

                wsRef.current.send(JSON.stringify({
                  type: "audio",
                  data: base64Audio,
                  sample_rate: micSampleRateRef.current,
                }));
              }
            };
        };
        setupAudioWorklet().catch(e => console.error("Error setting up audio worklet:", e));

        if (!withCamera) {
          ws.send(JSON.stringify({ type: "command", name: "no_camera" }));
          return;
        }
        // Start sending video frames (skip tick if another capture is in flight)
        intervalIdRef.current = setInterval(() => {
          void captureAndSendFrame().catch(() => {});
        }, 2000);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const message = JSON.parse(event.data);
          // The call can end while paused, so check this first.
          if (message.type === "ended" || message.type === "error") {
            hasEndedRef.current = true;
            onEnd(ENDED_NOTICE[message.reason] ?? UNAVAILABLE_NOTICE);
            return;
          }
          if (isPausedRef.current) return;
          if (message.type === "audio" && message.data) {
            playAudio(message.data);
          }
          // Live conversation transcript (both technician and ARIA)
          else if (message.type === "transcript" && message.text) {
            const role: "tech" | "aria" = message.role === "tech" ? "tech" : "aria";
            setMessages((prev) => [...prev, { role, text: message.text }]);
            if (role === "aria") {
              setCurrentAriaMessage(message.text);
            }
          }
          // THE KILL SWITCH: If the AI hears you, empty the queue and stop playing!
          else if (message.type === "interrupt") {
            console.log("User interrupted! Stopping scheduled playback...");
            stopScheduledPlayback();
          }
          else if (message.type === "frame_rejected" && message.reason === "too_large") {
            setFrameNotice("That picture didn't send. Hold the phone still.");
            if (frameNoticeTimeoutRef.current) {
              clearTimeout(frameNoticeTimeoutRef.current);
            }
            frameNoticeTimeoutRef.current = setTimeout(() => {
              setFrameNotice(null);
              frameNoticeTimeoutRef.current = null;
            }, 3000);
          }
        } catch (e) {
          console.error("Error parsing message", e);
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws) return;
        setStatus("Error");
      };
      ws.onclose = () => {
        clearTimeout(connectTimer);
        if (wsRef.current !== ws || hasEndedRef.current || !isMountedRef.current) return;
        setStatus("Disconnected");
        releaseMedia();
        setConnectionError("I couldn't reach ARIA. Check that your phone is online, then try again.");
        setIsCameraStarted(false);
      };

    } catch (err) {
      console.error("Error starting the call.", err);
      if (isMountedRef.current) {
        onEnd("ARIA needs your microphone to talk with you. Please allow it in your browser and try again.");
      }
    } finally {
      startInFlightRef.current = false;
      setIsStarting(false);
    }
  };

  // The video box only exists once the call screen is showing.
  useEffect(() => {
    if (isCameraStarted && videoRef.current) videoRef.current.srcObject = streamRef.current;
  }, [isCameraStarted]);

  // Only handle cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (frameNoticeTimeoutRef.current) clearTimeout(frameNoticeTimeoutRef.current);
      if (wsRef.current) wsRef.current.close();
      releaseMedia();
    };
  }, [releaseMedia]);

  const MAX_FRAME_LONG_SIDE = 768;
  const FRAME_JPEG_QUALITY = 0.55;
  const WS_DRAIN_MAX_MS = 1500;

  const acquireFrameCaptureLock = (wait: boolean): Promise<boolean> => {
    if (!frameCaptureLockHeldRef.current) {
      frameCaptureLockHeldRef.current = true;
      return Promise.resolve(true);
    }
    if (!wait) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      frameCaptureLockWaitersRef.current.push(() => {
        frameCaptureLockHeldRef.current = true;
        resolve(true);
      });
    });
  };

  const releaseFrameCaptureLock = () => {
    const next = frameCaptureLockWaitersRef.current.shift();
    if (next) {
      next();
    } else {
      frameCaptureLockHeldRef.current = false;
    }
  };

  const waitForWsDrain = (ws: WebSocket): Promise<void> =>
    new Promise((resolve) => {
      const deadline = performance.now() + WS_DRAIN_MAX_MS;
      const check = () => {
        if (ws.readyState !== WebSocket.OPEN) {
          resolve();
          return;
        }
        if (ws.bufferedAmount === 0 || performance.now() >= deadline) {
          resolve();
          return;
        }
        setTimeout(check, 10);
      };
      check();
    });

  const sendFrameBlob = async (blob: Blob, options?: { verify?: boolean }) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket not open");
    }
    if (options?.verify) {
      ws.send(JSON.stringify({ type: "frame_meta", verify: true }));
    }
    ws.send(blob);
    await waitForWsDrain(ws);
  };

  const captureAndSendFrame = async (options?: { verify?: boolean }): Promise<void> => {
    const acquired = await acquireFrameCaptureLock(!!options?.verify);
    if (!acquired) {
      return;
    }
    try {
      if (isPausedRef.current && !options?.verify) {
        return;
      }
      if (!videoRef.current || !canvasRef.current || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        throw new Error("Capture unavailable");
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');

      if (!ctx || video.videoWidth <= 0 || video.videoHeight <= 0) {
        throw new Error("Video not ready");
      }

      let targetW = video.videoWidth;
      let targetH = video.videoHeight;
      const longSide = Math.max(targetW, targetH);
      if (longSide > MAX_FRAME_LONG_SIDE) {
        const scale = MAX_FRAME_LONG_SIDE / longSide;
        targetW = Math.round(targetW * scale);
        targetH = Math.round(targetH * scale);
      }

      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(video, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', FRAME_JPEG_QUALITY);
      });
      if (!blob) {
        throw new Error("Failed to encode frame");
      }
      await sendFrameBlob(blob, options);
    } finally {
      releaseFrameCaptureLock();
    }
  };

  const stopScheduledPlayback = () => {
    for (const source of scheduledSourcesRef.current) {
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    scheduledSourcesRef.current = [];
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state !== 'closed') {
      nextPlaybackTimeRef.current = ctx.currentTime;
    }
  };

  const playAudio = async (base64Audio: string) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const binary = window.atob(base64Audio);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const pcm16 = new Int16Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 2
    );
    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32[i] = pcm16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(
      1,
      float32.length,
      OUTPUT_SAMPLE_RATE
    );
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (nextPlaybackTimeRef.current < now) {
      nextPlaybackTimeRef.current = now;
    }
    source.start(nextPlaybackTimeRef.current);
    nextPlaybackTimeRef.current += audioBuffer.duration;

    scheduledSourcesRef.current.push(source);
    source.onended = () => {
      const idx = scheduledSourcesRef.current.indexOf(source);
      if (idx >= 0) {
        scheduledSourcesRef.current.splice(idx, 1);
      }
    };
  };

  const handleTogglePause = () => {
    if (isPaused) {
      setIsPaused(false);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "command", name: "resume" }));
      }
    } else {
      setIsPaused(true);
      stopScheduledPlayback();
    }
  };

  // --- PUSH-TO-TALK ---
  // Mic audio only streams to the backend while the button is held down.
  const startTalking = () => {
    if (isPaused) return;
    // Resume the AudioContext in case the browser suspended it (mobile autoplay policy)
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }
    setIsHolding(true);
  };

  const stopTalking = () => {
    setIsHolding(false);
  };

  const handleManualVerify = async () => {
    if (verifyInFlightRef.current) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    verifyInFlightRef.current = true;
    setStatus("Connecting...");

    try {
      await captureAndSendFrame({ verify: true });
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "command", name: "verify" }));
      }
    } catch (e) {
      console.error("Verify frame send failed:", e);
    } finally {
      verifyInFlightRef.current = false;
      setTimeout(() => setStatus("AI Online"), 1500);
    }
  };

  const handleComplete = async () => {
    setIsCompleting(true);
    await onComplete?.();
    setIsCompleting(false);
  };

  const isOnline = status === 'AI Online';
  // ARIA's latest words are already shown large, so don't repeat them below.
  const earlierMessages = messages.at(-1)?.role === 'aria' ? messages.slice(0, -1) : messages;

  if (!isCameraStarted) {
    return (
      <main className="flex min-h-dvh flex-col justify-end bg-page px-4 py-6 text-lg text-gray-900">
        <div className="mx-auto w-full max-w-[420px] rounded-[28px] bg-white p-6">
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight">Talk to ARIA</h1>
          <p className="mt-3">Show her your router, and she&apos;ll guide you one step at a time.</p>
          <ul className="mt-5 divide-y divide-gray-200 border-y border-gray-200 text-gray-700">
            <li className="py-3">Your camera and voice go to Google&apos;s AI during the call.</li>
            <li className="py-3">Cover any password on the router first.</li>
            <li className="py-3">A call lasts up to three minutes.</li>
          </ul>
          <p role="alert" className="mt-4 font-medium">{connectionError}</p>
          <div className="mt-4 space-y-3">
            <PillButton onClick={startCameraAndAudio}>
              {isStarting ? 'Starting…' : connectionError ? 'Try again' : 'Start the call'}
            </PillButton>
            <PillButton variant="secondary" onClick={() => onEnd()}>Go back</PillButton>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-page text-lg text-gray-900">
      <canvas ref={canvasRef} className="hidden" />

      <div className="relative mx-auto h-[36%] w-full max-w-[420px] shrink-0 p-3 pb-0">
        <div className="relative h-full overflow-hidden rounded-[28px] bg-gray-900">
          <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
          {!hasCamera && (
            <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-white">
              Your camera is off. Tell ARIA what you see.
            </p>
          )}
          {label && (
            <p className="absolute left-3 top-3 rounded-full bg-white px-3 py-1 font-medium">{label}</p>
          )}
          {frameNotice && (
            <p role="status" className="absolute inset-x-3 bottom-3 rounded-2xl bg-white px-4 py-2 text-center">
              {frameNotice}
            </p>
          )}
        </div>
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-[420px] flex-1 flex-col gap-3 p-3">
        <div className="flex min-h-0 flex-1 flex-col rounded-[28px] bg-white p-5">
          <p className="font-semibold">ARIA</p>
          <p aria-live="polite" className="mt-1 max-h-32 shrink-0 overflow-y-auto text-xl leading-snug">
            {currentAriaMessage || (isOnline ? 'One moment…' : 'Calling ARIA. This can take up to a minute.')}
          </p>
          <div className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto border-t border-gray-200 pt-4">
            {earlierMessages.map((message, index) => (
              <p
                key={index}
                className={`w-fit max-w-[85%] rounded-3xl px-4 py-2.5 ${
                  message.role === 'tech' ? 'ml-auto bg-gray-900 text-white' : 'bg-gray-100'
                }`}
              >
                {message.text}
              </p>
            ))}
            <div ref={transcriptEndRef} />
          </div>
        </div>

        <button
          type="button"
          onPointerDown={startTalking}
          onPointerUp={stopTalking}
          onPointerLeave={stopTalking}
          onPointerCancel={stopTalking}
          onContextMenu={(e) => e.preventDefault()}
          disabled={!isOnline || isPaused}
          className={`min-h-16 w-full shrink-0 touch-none select-none rounded-full text-xl font-semibold text-white ${
            isHolding ? 'bg-gray-700' : 'bg-black'
          } disabled:bg-gray-500`}
        >
          {isHolding ? 'Listening…' : 'Hold to speak'}
        </button>
        <div className="grid shrink-0 grid-cols-3 gap-2">
          <PillButton variant="secondary" onClick={handleTogglePause}>{isPaused ? 'Resume' : 'Pause'}</PillButton>
          <PillButton variant="secondary" onClick={handleManualVerify}>Look again</PillButton>
          <PillButton variant="secondary" onClick={() => onEnd()}>End</PillButton>
        </div>
        {onComplete && (
          <PillButton variant="secondary" onClick={handleComplete}>
            {isCompleting ? 'Saving…' : 'Mark as complete'}
          </PillButton>
        )}
      </div>
    </main>
  );
}
