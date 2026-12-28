// Some mobile networks block onrender.com, where ARIA's server runs. When a phone
// can't reach it, the call comes here instead and is passed on, word for word.

import { ipAddress, upgradeWebSocket } from "@vercel/functions";
import { WebSocket } from "ws";

// Long enough for a sleeping server to wake, plus a three-minute call.
export const maxDuration = 300;
const CONNECT_TIMEOUT_MS = 70_000;
const WAKE_TIMEOUT_MS = 5_000;
// The server itself turns away pictures over 300KB.
const MAX_MESSAGE_BYTES = 512 * 1024;

export async function GET(request: Request) {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_WS_URL;
  if (!backendUrl) return new Response(null, { status: 503 });

  const headers: Record<string, string> = {
    // The server only accepts calls that come from our page, so let it check.
    origin: request.headers.get("origin") ?? "",
  };
  // Without this, everyone who calls through here would share one call limit.
  // The secret proves to the server that we wrote the address, not the caller.
  const secret = process.env.RELAY_SECRET?.trim();
  const address = ipAddress(request);
  if (secret && address) {
    headers["x-relay-secret"] = secret;
    headers["x-caller-address"] = address;
  }

  const server = new WebSocket(backendUrl + new URL(request.url).search, {
    headers,
    handshakeTimeout: CONNECT_TIMEOUT_MS,
  });
  const isOpen = await new Promise<boolean>((resolve) => {
    server.once("open", () => {
      // Hold back what it says until the phone is connected too.
      server.pause();
      resolve(true);
    });
    server.on("error", (error) => {
      console.error("Call relay:", error.message);
      resolve(false);
    });
  });
  if (!isOpen) return new Response(null, { status: 502 });

  try {
    return await upgradeWebSocket(
      (phone) => {
        server.on("message", (data, isBinary) => phone.send(data, { binary: isBinary }));
        phone.on("message", (data, isBinary) => server.send(data, { binary: isBinary }));
        server.on("close", () => phone.close());
        phone.on("close", () => server.close());
        phone.on("error", () => server.close());
        server.resume();
      },
      { maxPayload: MAX_MESSAGE_BYTES },
    );
  } catch (error) {
    server.terminate();
    throw error;
  }
}

// Wakes the server while the person is still reading. It sleeps when nobody calls.
export async function POST() {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_WS_URL;
  if (backendUrl) {
    await fetch(new URL("/", backendUrl.replace(/^ws/, "http")), {
      cache: "no-store",
      signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
    }).catch(() => {});
  }
  return new Response(null, { status: 204 });
}
