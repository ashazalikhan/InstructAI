// Connects a call to ARIA's server: straight to it, or through our own website
// (app/api/call/route.ts) when the phone's network blocks the server's address.

// A blocked address often never answers, so don't wait for it for long.
const DIRECT_TIMEOUT_MS = 4000;
// The server sleeps when nobody is using it and can take a minute to wake.
const RELAY_TIMEOUT_MS = 75000;

// Remembered until the page is reloaded, so that trying again doesn't wait again.
let isDirectBlocked = false;

// False if the connection fails, or isn't open in time.
function opens(ws: WebSocket, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ws.close();
      resolve(false);
    }, timeoutMs);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(true);
    };
    ws.onclose = () => {
      clearTimeout(timer);
      resolve(false);
    };
  });
}

// Null if neither way works. onAttempt gets each socket before it opens, so that
// the caller can close it, and returns false once the call is no longer wanted.
export async function connectCall(
  serverUrl: string,
  query: URLSearchParams,
  onAttempt: (ws: WebSocket) => boolean,
): Promise<WebSocket | null> {
  const direct = { url: serverUrl, timeoutMs: DIRECT_TIMEOUT_MS };
  const relay = {
    url: `${window.location.origin.replace(/^http/, "ws")}/api/call`,
    timeoutMs: RELAY_TIMEOUT_MS,
  };
  for (const way of isDirectBlocked ? [relay] : [direct, relay]) {
    const ws = new WebSocket(`${way.url}?${query}`);
    if (!onAttempt(ws)) {
      ws.close();
      return null;
    }
    if (await opens(ws, way.timeoutMs)) {
      isDirectBlocked = way === relay;
      return ws;
    }
  }
  return null;
}
