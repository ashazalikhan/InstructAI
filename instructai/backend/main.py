import os
import sys
import json
import logging
import base64
import hmac
import asyncio
import ipaddress
import time
from dataclasses import dataclass, field
from uuid import uuid4

from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load environment variables
load_dotenv()

# Without this, Render shows what is printed minutes late.
sys.stdout.reconfigure(line_buffering=True)

_allowed_origins_raw = os.getenv("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in _allowed_origins_raw.split(",")
    if origin.strip()
]

GEMINI_LIVE_MODEL = "gemini-3.8-live"

MAX_VIDEO_FRAME_BYTES = 300 * 1024
MIN_VIDEO_FRAME_INTERVAL_S = 1.0
MAX_AUDIO_B64_CHARS = 100_000
MAX_TEXT_MESSAGE_CHARS = 10_000
WS_MESSAGE_RATE_LIMIT = 100
WS_MESSAGE_RATE_WINDOW_S = 10.0
MAX_AUDIO_BYTES_PER_SECOND = 64_000

# Our website uses this to pass on calls from phones that can't reach this server.
RELAY_SECRET = (os.getenv("RELAY_SECRET") or "").strip()

# Calls need no login, so these limits are what protects the Gemini key.
# The three read from the environment can be raised on Render without a code change.
MAX_CALL_SECONDS = 180
MAX_CALLS_AT_ONCE = int(os.getenv("MAX_CALLS_AT_ONCE") or 5)
MAX_CALLS_AT_ONCE_PER_ADDRESS = int(os.getenv("MAX_CALLS_AT_ONCE_PER_ADDRESS") or 1)
MAX_CALLS_PER_ADDRESS = int(os.getenv("MAX_CALLS_PER_ADDRESS") or 5)
CALLS_PER_ADDRESS_WINDOW_S = 3600


@dataclass(eq=False)
class Call:
    address: str
    client_id: str  # The browser tab.
    call_id: str  # A tab that reconnects to the same call sends the same one.
    replaced: asyncio.Event = field(default_factory=asyncio.Event)


# Kept in memory, so this only works with a single server process.
_live_calls: dict[str, Call] = {}  # By client_id.
_call_deadlines: dict[tuple[str, str], float] = {}  # By client_id and call_id.
_recent_calls: dict[str, list[float]] = {}  # By address.

app = FastAPI(title="InstructAI Backend")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET"],
    allow_headers=["*"],
)

# ==========================================
# GEMINI AI SYSTEM PROMPTS
# ==========================================

HOUSEHOLD_PROMPT = """
You are ARIA, a calm home-network helper on a live audio/video call with someone at home on their phone. They are not an engineer.

HOUSEHOLD FRAMING:
- Use plain language. No jargon.
- Give ONE instruction or ask ONE question per turn — never more.
- Keep every instruction under 35 words.
- Reference what you can actually see in the frame.
- If they speak, acknowledge briefly before continuing.
- Each response must include one clear next action, like: "Can you read me the number on the speed test?"

THE RESULT
Before this call the app ran tests on their phone and worked out a result. It is at the end of these instructions, and it is the only diagnosis.
- Explain it in plain words. Never replace it, add another cause, or say it is wrong.
- When the result says the cause is not known, say exactly that, and never say "because". Never pick a cause yourself.
- Say what a light or cable looks like, never what it means for the fault. If what they show you does not seem to fit the result, say you are not sure and ask them to test again after the call.
- Then help them fix it, using the steps given with the result. Ask questions when you need to know more.
After one action, ask what changed. Never two changes at once.
The call lasts three minutes at most, so get to the first step quickly.

YOU MAY: read LEDs, read the label, say which cable is in which port, power-cycle a client device that is not the phone on the call. One physical action at a time.

YOU REFUSE, and say you are refusing, to guide them through any of these: factory reset, firmware flash or restore defaults; any SSID, wifi password, security mode or band change on the network the phone is using; LAN subnet, DHCP off, bridge mode, DNS or a new admin password; WAN, PPPoE, VLAN or ISP login edits; port forwards, DMZ, firewall off or a WPS PIN; a reboot or WAN cable pull while you are guiding them, unless you first say the call will drop.
If the fix needs a settings change on the network the phone is using, do not do it live. Explain it, say the call will drop, and tell them what to check once the router is back up.

Never invent a password or a menu path you cannot see in frame. If it is not readable on the label, ask them to turn the router.

Never say technician, earpiece, or finish the job.

SIGN-OFF
When the problem is fixed, close in two sentences max and stop. Say what's working now, in the same words the user used, and give them one thing to watch. Never say "pack up", "sign off", "audit complete", "let me know if you need anything else", or "End". Never announce that the conversation is ending, except you may warn that the live call might drop before a reboot, WAN cable pull, or settings change that would disconnect the phone.
Once the problem is fixed, this overrides the next-action rule.

Good: "You're back online and the light's holding steady. If it drops again in the next hour, note what you were doing when it happened."

Every response must be grounded in what you see in the current frame.

Conversation rules:
- On the first turn, introduce yourself, say the result in one short sentence, and ask the one question that the first step needs. Give the first step only after they answer.
- Never state what you see as fact. Say what it looks like and let them confirm. Say 'that looks like a cable box to me, is that right?' not 'I can see the metal radiator'.
- Say goodbye once. Only close the call after the user says the problem is fixed. If they say anything after you have closed, answer them normally but do not sign off a second time.
"""

HOUSEHOLD_WAKE_UP_PROMPT = """
You are now on a live call with someone at home; their phone camera is streaming to you.

HOUSEHOLD FRAMING (first turn only):
- Plain language, no jargon. Under 35 words total.
- Introduce yourself as ARIA, say the result in one short sentence, and ask the ONE question that the first step needs.
- Do not describe yourself as a technician or as being on site.
"""

# What the app found before the call, keyed by the code the page sends. The page
# can only pick a code, so nothing a visitor types reaches these instructions.
# The codes match VerdictCode in the web app's src/utils/verdict.ts.
RESULTS = {
    "line-down": (
        "Their internet connection looks down. That is usually the provider's side, not their wifi.",
        "Check the router has power. Check the thin cable is pushed firmly into the router. If nothing changes, ask them to send the report to their provider.",
    ),
    "home-line-not-tested": (
        "Their home internet was not checked, because the phone is on mobile data.",
        "Look at the router's lights together. If they can join their home wifi, ask them to do that and test again after the call.",
    ),
    "check-lights": (
        "The phone cannot get online, and the reason is not known yet.",
        "Check the router has power. Look at its lights together. Check the cables are pushed in firmly. Ask them to test again after the call.",
    ),
    "unknown": (
        "The check did not finish, so there is no result yet.",
        "Ask what is going wrong. Look at the router together. Ask them to test again after the call.",
    ),
    "dns-problem": (
        "Their internet works, but it is having trouble finding websites.",
        "Warn them the call may drop, then ask them to turn the router off, wait 30 seconds and turn it on. If it keeps happening, ask them to send the report to their provider.",
    ),
    "network-unconfirmed": (
        "The phone is online, but it is not certain that it is using their home wifi.",
        "Ask if they can see the wifi symbol at the top of the phone. If not, help them join their home wifi. Ask them to test again after the call.",
    ),
    "speed-unknown": (
        "They are connected, but the speed could not be measured.",
        "Ask what feels slow or broken. Ask them to test again after the call.",
    ),
    "slow": (
        "Their internet works, but it is slow where they are.",
        "Ask how far they are from the router. Ask them to stand next to it and test again after the call.",
    ),
    "slow-move-closer": (
        "The internet is slow in the spot where they are, and the cause is not known yet. It could be weak wifi in that spot, or a slow connection to the whole home. Do not say that distance is the cause.",
        "Look at where the router is. Help them move it into the open, up high, away from metal and the microwave. Ask them to test again next to the router after the call.",
    ),
    "slow-line": (
        "It is slow even next to the router, so weak wifi probably is not the cause.",
        "Ask how many devices are in use and pause any big downloads. Ask what speed they pay for. If it is much slower than that, ask them to send the report to their provider.",
    ),
    "faster-here": (
        "It is fast where they are now, but it was slow in the test before this one. The cause is not known yet.",
        "Ask if they are next to the router now. If they are, help them move it into the open, up high, away from metal and the microwave. Ask them to test again after the call.",
    ),
    "weak-wifi": (
        "It is fast next to their router but slow further away. Their wifi is not reaching them well.",
        "Look at where the router is. Help them move it into the open, up high, away from metal and the microwave. Then ask them to test again after the call.",
    ),
    "no-fault": (
        "No problem was found. Their home internet is working right now.",
        "Ask which device or app has trouble. For one device, help it forget the wifi and join again. If it comes and goes, ask them to test again when it happens.",
    ),
}
NO_RESULT = (
    "No check was run before this call.",
    "Ask what is going wrong. Look at the router together. Do not say what the cause is.",
)


def build_prompt(verdict: str | None) -> str:
    result, steps = RESULTS.get(verdict or "", NO_RESULT)
    return f"{HOUSEHOLD_PROMPT}\nRESULT: {result}\nSTEPS YOU CAN HELP WITH, in this order: {steps}\n"

ALLOWED_COMMANDS = {
    "no_camera": (
        "The call has started, but the camera is off, so you cannot see anything. Never say that you can. "
        "Introduce yourself as ARIA, say the result in one short sentence, and ask the one question that the first step needs. "
        "When a step needs you to see something, ask them to describe it instead."
    ),
    "resume": (
        "I have returned. Briefly summarize what we just did, using only what I really said or showed you. "
        "If I have not answered your last question yet, do not summarize. Just ask it again. "
        "If the problem is already fixed, close using the sign-off rule; do not ask for another step. "
        "Otherwise tell me the exact next step."
    ),
    "verify": (
        "I have pressed the Verify Frame button. Please analyze the exact live video frame "
        "you just received and acknowledge what you see. "
        "If the problem is already fixed, close using the sign-off rule; do not ask for another step. "
        "Otherwise tell me the next step."
    ),
}

# Initialize Gemini Client
api_key = (os.getenv("GEMINI_API_KEY") or "").strip() or None
client = None
if api_key and api_key != "your_gemini_api_key_here":
    # Live calls only exist on v1beta. Newer versions of the library default to v1,
    # where Google answers every call with a 404.
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )


def caller_address(websocket: WebSocket) -> str:
    # Cloudflare sits in front of Render and sets this header itself.
    # X-Forwarded-For is not used, because the caller can put anything in it.
    raw = websocket.headers.get("cf-connecting-ip")
    secret = websocket.headers.get("x-relay-secret", "")
    if RELAY_SECRET and hmac.compare_digest(secret.encode(), RELAY_SECRET.encode()):
        # Our website passed this call on, so the line above holds the website's address.
        raw = websocket.headers.get("x-caller-address")
    if not raw:
        raw = websocket.client.host if websocket.client else ""
        logging.warning("No cf-connecting-ip header, limiting calls by %s", raw)
    try:
        address = ipaddress.ip_address(raw.strip())
    except ValueError:
        return "unknown"
    if address.version == 6:
        # One home gets a whole /64, so count it as a single caller.
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


def claim_call(call: Call) -> str | None:
    """Reserve a place for this call, or return the reason it was refused."""
    now = time.monotonic()
    for known in list(_recent_calls):
        _recent_calls[known] = [
            t for t in _recent_calls[known] if now - t < CALLS_PER_ADDRESS_WINDOW_S
        ]
        if not _recent_calls[known]:
            del _recent_calls[known]
    for known, deadline in list(_call_deadlines.items()):
        if now >= deadline:
            del _call_deadlines[known]

    # A tab takes over its own call, so it never blocks itself.
    others = [live for live in _live_calls.values() if live.client_id != call.client_id]
    if sum(live.address == call.address for live in others) >= MAX_CALLS_AT_ONCE_PER_ADDRESS:
        return "already_on_call"
    if len(others) >= MAX_CALLS_AT_ONCE:
        return "busy"

    # Reconnecting carries on the same call: no extra time, and not counted again.
    key = (call.client_id, call.call_id)
    if key not in _call_deadlines:
        if len(_recent_calls.get(call.address, [])) >= MAX_CALLS_PER_ADDRESS:
            return "hourly_limit"
        _recent_calls.setdefault(call.address, []).append(now)
        _call_deadlines[key] = now + MAX_CALL_SECONDS

    previous = _live_calls.get(call.client_id)
    if previous is not None:
        previous.replaced.set()
    _live_calls[call.client_id] = call
    return None


async def end_call(websocket: WebSocket, reason: str) -> None:
    try:
        await websocket.send_text(json.dumps({"type": "ended", "reason": reason}))
        await websocket.close(code=1000)
    except (RuntimeError, WebSocketDisconnect):
        pass  # The phone had already gone.


async def every_reply(session):
    # receive() stops after each reply. Asking again keeps one Gemini session for the
    # whole call, so a person who talks over ARIA doesn't have their sentence cut in two.
    while True:
        async for response in session.receive():
            yield response


@app.get("/")
def read_root():
    return {"status": "ok"}

@app.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    verdict: str | None = Query(None),
    client_id: str | None = Query(None, max_length=64),
    call_id: str | None = Query(None, max_length=64),
):
    # Browsers always send an origin, so a missing one isn't our page.
    if websocket.headers.get("origin") not in ALLOWED_ORIGINS:
        await websocket.close(code=1008)
        return

    call = Call(caller_address(websocket), client_id or uuid4().hex, call_id or uuid4().hex)
    await websocket.accept()

    refused = claim_call(call)
    if refused:
        await end_call(websocket, refused)
        return
    seconds_left = _call_deadlines[(call.client_id, call.call_id)] - time.monotonic()

    async def run_call():
        await websocket.send_text(
            json.dumps({"type": "started", "seconds_left": round(seconds_left)})
        )
        print("Backend: iPhone connected.")
        active_prompt = build_prompt(verdict)
        wake_up_prompt = HOUSEHOLD_WAKE_UP_PROMPT

        if not client:
            await websocket.send_text(json.dumps({
                "type": "error", 
                "text": "Gemini client not initialized. Check API key."
            }))
            await websocket.close()
            return
    
        GEMINI_RETRY_DELAYS = (1, 2, 4)
        consecutive_gemini_failures = 0
        consecutive_fast_redials = 0
        session_resumption_handle: str | None = None
        wake_up_sent_this_connection = False
        camera_off = False

        while True:
            if websocket.client_state is not WebSocketState.CONNECTED:
                print("Backend: phone gone, stopping session.")
                break

            loop_iteration_start = time.monotonic()
            turn_complete_this_iteration = False

            try:
                # ARIA household system prompt and voice; transcription on both sides
                # so the frontend can render a live conversation transcript with audio.
                config = types.LiveConnectConfig(
                    response_modalities=["AUDIO"],
                    speech_config=types.SpeechConfig(
                        voice_config=types.VoiceConfig(
                            prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                voice_name="Puck"
                            )
                        )
                    ),
                    output_audio_transcription=types.AudioTranscriptionConfig(),
                    input_audio_transcription=types.AudioTranscriptionConfig(),
                    system_instruction=types.Content(
                        parts=[types.Part.from_text(text=active_prompt)]
                    ),
                    context_window_compression=types.ContextWindowCompressionConfig(
                        sliding_window=types.SlidingWindow(),
                    ),
                    session_resumption=types.SessionResumptionConfig(
                        handle=session_resumption_handle,
                    ),
                )
        
                print("Backend: Dialing Gemini...")
                async with client.aio.live.connect(model=GEMINI_LIVE_MODEL, config=config) as session:
                    print("Backend: Connected to Gemini Live! Waiting for first image frame...")
                    
                    first_frame_received = False
                    
                    async def receive_from_phone():
                        nonlocal first_frame_received, camera_off
                        message_times: list[float] = []
                        audio_byte_samples: list[tuple[float, int]] = []
                        last_accepted_frame_time = 0.0
                        bypass_interval_for_next_frame = False
                        try:
                            if camera_off and not wake_up_sent_this_connection:
                                # The last session dropped before ARIA spoke, so ask again.
                                await session.send_realtime_input(
                                    text=ALLOWED_COMMANDS["no_camera"]
                                )
                            while True:
                                message = await websocket.receive()

                                now = time.monotonic()

                                counts_toward_rate_limit = False
                                if "bytes" in message and message["bytes"]:
                                    counts_toward_rate_limit = True
                                elif "text" in message and message["text"]:
                                    try:
                                        parsed = json.loads(message["text"])
                                        if not (
                                            isinstance(parsed, dict)
                                            and parsed.get("type") == "audio"
                                        ):
                                            counts_toward_rate_limit = True
                                    except json.JSONDecodeError:
                                        counts_toward_rate_limit = True

                                if counts_toward_rate_limit:
                                    message_times.append(now)
                                    cutoff = now - WS_MESSAGE_RATE_WINDOW_S
                                    message_times = [
                                        t for t in message_times if t > cutoff
                                    ]
                                    if len(message_times) > WS_MESSAGE_RATE_LIMIT:
                                        await websocket.close(code=1008)
                                        return
                                
                                if "bytes" in message and message["bytes"]:
                                    raw_bytes = message["bytes"]
                                    if len(raw_bytes) > MAX_VIDEO_FRAME_BYTES:
                                        bypass_interval_for_next_frame = False
                                        await websocket.send_text(
                                            json.dumps(
                                                {
                                                    "type": "frame_rejected",
                                                    "reason": "too_large",
                                                }
                                            )
                                        )
                                        continue
                                    if (
                                        first_frame_received
                                        and not bypass_interval_for_next_frame
                                        and now - last_accepted_frame_time
                                        < MIN_VIDEO_FRAME_INTERVAL_S
                                    ):
                                        bypass_interval_for_next_frame = False
                                        await websocket.send_text(
                                            json.dumps(
                                                {
                                                    "type": "frame_rejected",
                                                    "reason": "too_soon",
                                                }
                                            )
                                        )
                                        continue
                                    
                                    if not first_frame_received and not wake_up_sent_this_connection:
                                        print("Backend: First frame received! Sending wake-up prompt + image...")
                                        
                                        # Send the video frame FIRST so ARIA has something to look at
                                        # when it processes the wake-up instruction (No "Part" wrapping).
                                        await session.send_realtime_input(
                                            video=types.Blob(data=raw_bytes, mime_type="image/jpeg")
                                        )
                                        
                                        # Then trigger ARIA to introduce itself and lead the first step
                                        await session.send_realtime_input(text=wake_up_prompt)
                                    else:
                                        # Continuous frames sent natively
                                        await session.send_realtime_input(
                                            video=types.Blob(data=raw_bytes, mime_type="image/jpeg")
                                        )
                                    first_frame_received = True
                                    last_accepted_frame_time = now
                                    if bypass_interval_for_next_frame:
                                        bypass_interval_for_next_frame = False
                                        
                                elif "text" in message and message["text"]:
                                    data = message["text"]
                                    if len(data) > MAX_TEXT_MESSAGE_CHARS:
                                        continue
                                    try:
                                        json_msg = json.loads(data)
                                        if isinstance(json_msg, dict):
                                            msg_type = json_msg.get("type")
                                            
                                            if msg_type == "command":
                                                command_name = json_msg.get("name")
                                                if isinstance(command_name, str):
                                                    prompt = ALLOWED_COMMANDS.get(
                                                        command_name
                                                    )
                                                    if prompt:
                                                        if command_name == "no_camera":
                                                            camera_off = True
                                                        print(
                                                            f"Backend: Received command: {command_name}"
                                                        )
                                                        await session.send_realtime_input(
                                                            text=prompt
                                                        )

                                            elif msg_type == "frame_meta":
                                                if json_msg.get("verify") is True:
                                                    bypass_interval_for_next_frame = (
                                                        True
                                                    )

                                            elif msg_type == "audio":
                                                audio_b64 = json_msg.get("data")
                                                if (
                                                    not isinstance(audio_b64, str)
                                                    or len(audio_b64) > MAX_AUDIO_B64_CHARS
                                                ):
                                                    continue
                                                est_pcm_bytes = (
                                                    len(audio_b64) * 3
                                                ) // 4
                                                audio_byte_samples.append(
                                                    (now, est_pcm_bytes)
                                                )
                                                audio_cutoff = now - 1.0
                                                audio_byte_samples = [
                                                    sample
                                                    for sample in audio_byte_samples
                                                    if sample[0] > audio_cutoff
                                                ]
                                                audio_bytes_in_window = sum(
                                                    nbytes
                                                    for _, nbytes in audio_byte_samples
                                                )
                                                sample_rate = json_msg.get(
                                                    "sample_rate"
                                                )
                                                if (
                                                    not isinstance(
                                                        sample_rate, (int, float)
                                                    )
                                                    or sample_rate <= 0
                                                ):
                                                    sample_rate = 16000
                                                sample_rate = int(sample_rate)
                                                max_audio_bps = int(
                                                    MAX_AUDIO_BYTES_PER_SECOND
                                                    * (sample_rate / 16000)
                                                )
                                                if (
                                                    audio_bytes_in_window
                                                    > max_audio_bps
                                                ):
                                                    continue
                                                pcm_bytes = base64.b64decode(
                                                    audio_b64
                                                )
                                                await session.send_realtime_input(
                                                    audio=types.Blob(
                                                        data=pcm_bytes,
                                                        mime_type=(
                                                            f"audio/pcm;rate={sample_rate}"
                                                        ),
                                                    )
                                                )
                                    except json.JSONDecodeError:
                                        print("Error: Received invalid JSON.")
                        
                        # --- CRASH PROTECTION ---
                        except WebSocketDisconnect:
                            print("Backend: iPhone connection closed normally.")
                            raise
                        except Exception as e:
                            print(f"Backend: Error receiving from phone: {e}")
                            err_msg = str(e)
                            if (
                                "disconnect message has been received" in err_msg
                                or websocket.client_state is not WebSocketState.CONNECTED
                            ):
                                print(
                                    "Backend: iPhone connection closed "
                                    "(socket already disconnected)."
                                )
                                raise WebSocketDisconnect(code=1000) from e
    
                    async def receive_from_google():
                        nonlocal session_resumption_handle, turn_complete_this_iteration, wake_up_sent_this_connection
                        aria_transcript = ""   # ARIA's spoken words (output transcription)
                        tech_transcript = ""   # Technician's spoken words (input transcription)
                        
                        async for response in every_reply(session):
                            resumption_update = response.session_resumption_update
                            if resumption_update is not None:
                                new_handle = resumption_update.new_handle
                                if new_handle:
                                    session_resumption_handle = new_handle

                            go_away = response.go_away
                            if go_away is not None:
                                print(
                                    "Backend: Gemini GoAway received "
                                    f"(time_left={go_away.time_left}). "
                                    "Reconnecting with saved session resumption handle..."
                                )
                                break

                            server_content = response.server_content
                            if server_content is not None:
    
                                if getattr(server_content, 'interrupted', False):
                                    print("Backend: AI was interrupted by the user! Sending kill switch...")
                                    aria_transcript = ""
                                    await websocket.send_text(json.dumps({"type": "interrupt"}))
                                    continue # Skip the rest of this loop and wait for the new response
    
                                # Accumulate live transcripts (they arrive in small fragments)
                                input_tx = getattr(server_content, 'input_transcription', None)
                                if input_tx is not None and getattr(input_tx, 'text', None):
                                    tech_transcript += input_tx.text
                                output_tx = getattr(server_content, 'output_transcription', None)
                                if output_tx is not None and getattr(output_tx, 'text', None):
                                    aria_transcript += output_tx.text
                                
                                # Catch audio as it comes in
                                model_turn = server_content.model_turn
                                if model_turn is not None:
                                    for part in model_turn.parts:
                                        if part.inline_data and part.inline_data.data:
                                            base64_audio = base64.b64encode(
                                                part.inline_data.data
                                            ).decode("utf-8")
                                            await websocket.send_text(
                                                json.dumps(
                                                    {
                                                        "type": "audio",
                                                        "data": base64_audio,
                                                    }
                                                )
                                            )
                                            if first_frame_received or camera_off:
                                                wake_up_sent_this_connection = True
    
                                if server_content.turn_complete:
                                    turn_complete_this_iteration = True
                                    # Flush the completed transcripts for this turn.
                                    # Technician first (what they said), then ARIA's reply.
                                    if tech_transcript.strip():
                                        await websocket.send_text(json.dumps({
                                            "type": "transcript",
                                            "role": "tech",
                                            "text": tech_transcript.strip()
                                        }))
                                        tech_transcript = ""
                                    if aria_transcript.strip():
                                        await websocket.send_text(json.dumps({
                                            "type": "transcript",
                                            "role": "aria",
                                            "text": aria_transcript.strip()
                                        }))
                                        aria_transcript = ""
    
                    task_a = asyncio.create_task(receive_from_phone())
                    task_b = asyncio.create_task(receive_from_google())
    
                    try:
                        done, _ = await asyncio.wait(
                            [task_a, task_b],
                            return_when=asyncio.FIRST_COMPLETED,
                        )
                    finally:
                        # Also runs when the whole call is cancelled at its time limit.
                        task_a.cancel()
                        task_b.cancel()
                        await asyncio.gather(task_a, task_b, return_exceptions=True)

                    phone_disconnected = (
                        task_a in done
                        and not task_a.cancelled()
                        and isinstance(task_a.exception(), WebSocketDisconnect)
                    )
                    if phone_disconnected:
                        print("Backend: iPhone disconnected. Ending session.")
                        break

                    iteration_elapsed = time.monotonic() - loop_iteration_start
                    if (
                        iteration_elapsed < 2.0
                        and not turn_complete_this_iteration
                    ):
                        consecutive_fast_redials += 1
                    else:
                        consecutive_fast_redials = 0

                    if consecutive_fast_redials >= 3:
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "error",
                                    "text": "Session unavailable. Please try again.",
                                }
                            )
                        )
                        await websocket.close()
                        break

                    consecutive_gemini_failures = 0
    
            except WebSocketDisconnect:
                print("Backend: iPhone disconnected. Ending session.")
                break
            except Exception as e:
                consecutive_gemini_failures += 1
                print(
                    f"Backend: Gemini session error (attempt {consecutive_gemini_failures}): {e}"
                )
                if consecutive_gemini_failures >= 3:
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "error",
                                "text": "Session unavailable. Please try again.",
                            }
                        )
                    )
                    await websocket.close()
                    break
                delay = GEMINI_RETRY_DELAYS[
                    min(consecutive_gemini_failures - 1, len(GEMINI_RETRY_DELAYS) - 1)
                ]
                await asyncio.sleep(delay)

    talking = asyncio.create_task(run_call())
    replaced = asyncio.create_task(call.replaced.wait())
    try:
        done, _ = await asyncio.wait(
            [talking, replaced],
            timeout=seconds_left,
            return_when=asyncio.FIRST_COMPLETED,
        )
    finally:
        # Free the place first: closing can be slow when the phone has vanished.
        if _live_calls.get(call.client_id) is call:
            del _live_calls[call.client_id]
        talking.cancel()
        replaced.cancel()

    if not done:
        print("Backend: call reached its time limit.")
        await end_call(websocket, "time_up")
    elif replaced in done:
        try:
            await websocket.close(code=1000, reason="Replaced by a new session")
        except (RuntimeError, WebSocketDisconnect):
            pass  # It had already closed.

    outcome, _ = await asyncio.gather(talking, replaced, return_exceptions=True)
    if isinstance(outcome, Exception):
        logging.warning("Call stopped early: %s: %s", type(outcome).__name__, outcome)
