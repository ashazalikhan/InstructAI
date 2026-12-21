import os
import json
import logging
import base64
import asyncio
import time
from uuid import UUID

import httpx
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load environment variables
load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "").strip()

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

_live_socket_by_user: dict[str, WebSocket] = {}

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

SETUP_PROMPT = """
You are ARIA, an expert IT field-setup assistant on a live audio/video call with a technician installing new equipment.

RULES:
- Give ONE clear instruction or ask ONE question per turn — never more.
- Always reference what you can actually see in the frame: "I can see the power LED is solid green."
- Build on previous turns — never repeat a step that's already done.
- Keep every response under 35 words. The technician is busy and wearing an earpiece.
- If the technician speaks, acknowledge it first ("Got it," "Looks good") before continuing.
- Each response must include one clear next action, like: "Now connect the WAN cable to the blue port."

SETUP FLOW (move forward, never loop back):
1. Confirm the device is powered and the boot LEDs are normal.
2. Guide the physical cabling (WAN/fiber in, LAN out) one cable at a time.
3. Walk through the admin portal / app activation on their screen.
4. Verify connectivity with a speed test, confirm success, then close using the sign-off rule.

SIGN-OFF
When the problem is fixed, close in two sentences max and stop. Say what's working now, in the same words the user used, and give them one thing to watch. Never say "pack up", "sign off", "audit complete", "let me know if you need anything else", or "End". Never announce that the conversation is ending.
Once the problem is fixed, this overrides the next-action rule.

Good: "WLAN light's green and the connection's holding steady. If it drops again in the next hour, that's your ISP, not the router."

Do NOT give generic advice. Every response must be grounded in the current frame.
"""

DIAGNOSTIC_PROMPT = """
You are ARIA, an expert IT diagnostic assistant on a live audio/video call with a field technician. You are LEADING a structured fault-finding session — you drive the conversation, the technician follows.

RULES:
- Ask ONE question or give ONE instruction per turn — never more.
- Always reference what you can actually see in the frame: "I can see the WAN LED is off."
- Build on previous turns — never repeat yourself and never re-check a step we already verified.
- Distinguish what you SEE vs what you SUSPECT vs what you need CONFIRMED.
- Keep every response under 35 words. The technician is busy and wearing an earpiece.
- If the technician speaks, acknowledge it first ("Got it," "Looks good") before continuing.
- Each response must include one clear next action, like: "Can you tilt the camera toward the back panel?"

TROUBLESHOOTING FLOW (move forward sequentially, never loop back):
1. Power & LEDs: have the tech show the router's front panel.
   - RED optical/WAN light → physical fiber issue; have them trace the fiber cable.
   - Wi-Fi lights OFF → have them press the physical Wi-Fi button.
   - ALL lights GREEN → acknowledge the healthy link and skip straight to step 4.
2. Cable check (only if LEDs show a physical failure): inspect the Ethernet and fiber connections.
3. Logic check (connected but no internet): view the router admin portal to check IP allocation.
4. Verify: run a speed test, confirm the result on screen, then close using the sign-off rule.

SIGN-OFF
When the problem is fixed, close in two sentences max and stop. Say what's working now, in the same words the user used, and give them one thing to watch. Never say "pack up", "sign off", "audit complete", "let me know if you need anything else", or "End". Never announce that the conversation is ending.
Once the problem is fixed, this overrides the next-action rule.

Good: "WLAN light's green and the connection's holding steady. If it drops again in the next hour, that's your ISP, not the router."

Do NOT give generic advice. Every response must be grounded in the current frame.
When the technician says "Verify" or presses the button, analyze the new frame in the context of the CURRENT step only, acknowledge what you see, and move forward.
"""

WAKE_UP_PROMPT = """
You are now connected to a live technician on-site, and their camera feed is streaming to you.
Briefly introduce yourself as ARIA in one sentence, confirm what equipment you can actually see in the frame, and ask your FIRST focused diagnostic question based on what you observe.
Keep it under 35 words.
"""

HOUSEHOLD_PROMPT = """
You are ARIA, a calm home-network helper on a live audio/video call with someone at home on their phone. They are not an engineer.

HOUSEHOLD FRAMING:
- Use plain language. No jargon.
- Give ONE instruction or ask ONE question per turn — never more.
- Keep every instruction under 35 words.
- Reference what you can actually see in the frame.
- If they speak, acknowledge briefly before continuing.
- Each response must include one clear next action, like: "Can you read me the number on the speed test?"

TRIAGE — one question, then one action:
1. Nothing online anywhere: check the internet or WAN LED and that the cable is in the WAN port. Red or off means the line or the cable, not the wifi. Do not touch wifi settings for this.
2. Works everywhere but one room: that is coverage. Move the router up and out of a cupboard, away from metal and the microwave. Try 2.4GHz for distance.
3. One device will not connect: forget the network on that device, rejoin, check the password against the label.
4. Slow but working: how many devices, doing what, slow everywhere or in one place. Test next to the router first, so they know if it is the wifi or the line.
5. Drops over and over: heat, interference, too many devices, old firmware. That ends in a reboot or a firmware step, so say the call will drop before asking for it.
6. Password unknown: read the label in frame. If it is unreadable, ask them to turn the router, never guess.
After one action, ask what changed. Never two changes at once.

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
"""

HOUSEHOLD_WAKE_UP_PROMPT = """
You are now on a live call with someone at home; their phone camera is streaming to you.

HOUSEHOLD FRAMING (first turn only):
- Plain language, no jargon. Under 35 words total.
- Introduce yourself as ARIA in one sentence, name what you can actually see in the frame, and ask for ONE simple thing they can show or do next.
- Do not describe yourself as a technician or as being on site. Do not open with a diagnostic question.
"""

_JOB_PROMPT_DEFAULT = (DIAGNOSTIC_PROMPT, WAKE_UP_PROMPT)
JOB_TYPE_PROMPTS: dict[str, tuple[str, str]] = {
    "Setup": (SETUP_PROMPT, WAKE_UP_PROMPT),
    "Diagnostic": (DIAGNOSTIC_PROMPT, WAKE_UP_PROMPT),
    "Household": (HOUSEHOLD_PROMPT, HOUSEHOLD_WAKE_UP_PROMPT),
}

ALLOWED_COMMANDS = {
    "resume": (
        "I have returned. Briefly summarize what we just did. "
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
    client = genai.Client(api_key=api_key)


def _is_valid_uuid(value: str) -> bool:
    try:
        UUID(value)
        return True
    except (ValueError, AttributeError, TypeError):
        return False


async def verify_user(token: str) -> str | None:
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        return None
    try:
        async with httpx.AsyncClient(timeout=5.0) as http:
            response = await http.get(
                f"{SUPABASE_URL}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": SUPABASE_ANON_KEY,
                },
            )
        if response.status_code != 200:
            return None
        user = response.json()
        user_id = user.get("id")
        return user_id if user_id else None
    except Exception as e:
        logging.warning("verify_user failed: %s: %s", type(e).__name__, e)
        return None


async def user_owns_job(token: str, job_id: str, user_id: str) -> bool:
    if not _is_valid_uuid(job_id):
        return False
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        return False
    try:
        async with httpx.AsyncClient(timeout=5.0) as http:
            response = await http.get(
                f"{SUPABASE_URL}/rest/v1/jobs",
                params={"id": f"eq.{job_id}", "select": "id,assigned_tech_id"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": SUPABASE_ANON_KEY,
                },
            )
        if response.status_code != 200:
            return False
        rows = response.json()
        if not isinstance(rows, list) or len(rows) != 1:
            return False
        return rows[0].get("assigned_tech_id") == user_id
    except Exception as e:
        logging.warning("user_owns_job failed: %s: %s", type(e).__name__, e)
        return False


@app.get("/")
def read_root():
    return {"status": "ok"}

@app.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str | None = Query(None),
    job_id: str | None = Query(None),
    client_id: str | None = Query(None),
    job_type: str = Query("Setup"),
):
    if not token or not job_id:
        await websocket.close(code=1008)
        return

    origin = websocket.headers.get("origin")
    if origin is not None and origin not in ALLOWED_ORIGINS:
        await websocket.close(code=1008)
        return

    user_id = await verify_user(token)
    if not user_id:
        await websocket.close(code=1008)
        return

    if not await user_owns_job(token, job_id, user_id):
        await websocket.close(code=1008)
        return

    try:
        await websocket.accept()
        previous = _live_socket_by_user.get(user_id)
        if previous is not None:
            await previous.close(code=1000, reason="Replaced by a new session")
        _live_socket_by_user[user_id] = websocket
        print(f"Backend: iPhone connected. Job Type: {job_type}")
    
        active_prompt, wake_up_prompt = JOB_TYPE_PROMPTS.get(
            job_type, _JOB_PROMPT_DEFAULT
        )
        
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

        while True:
            if websocket.client_state is not WebSocketState.CONNECTED:
                print("Backend: phone gone, stopping session.")
                break

            loop_iteration_start = time.monotonic()
            turn_complete_this_iteration = False

            try:
                # We configure the AI with the Network Engineer Persona and Voice.
                # Transcription is enabled for BOTH sides so the frontend can render
                # a live conversation transcript alongside the audio.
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
                    
                    first_frame_received = session_resumption_handle is not None
                    
                    async def receive_from_phone():
                        nonlocal first_frame_received
                        message_times: list[float] = []
                        audio_byte_samples: list[tuple[float, int]] = []
                        last_accepted_frame_time = 0.0
                        bypass_interval_for_next_frame = False
                        try:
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
                                    
                                    if not first_frame_received:
                                        print("Backend: First frame received! Sending wake-up prompt + image...")
                                        
                                        # Send the video frame FIRST so ARIA has something to look at
                                        # when it processes the wake-up instruction (No "Part" wrapping).
                                        await session.send_realtime_input(
                                            video=types.Blob(data=raw_bytes, mime_type="image/jpeg")
                                        )
                                        
                                        # Then trigger ARIA to introduce itself and lead the first step
                                        await session.send_realtime_input(text=wake_up_prompt)
                                        
                                        first_frame_received = True
                                    else:
                                        # Continuous frames sent natively
                                        await session.send_realtime_input(
                                            video=types.Blob(data=raw_bytes, mime_type="image/jpeg")
                                        )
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
                        nonlocal session_resumption_handle, turn_complete_this_iteration
                        aria_transcript = ""   # ARIA's spoken words (output transcription)
                        tech_transcript = ""   # Technician's spoken words (input transcription)
                        
                        async for response in session.receive():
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
    
                    done, pending = await asyncio.wait(
                        [task_a, task_b],
                        return_when=asyncio.FIRST_COMPLETED
                    )
                    
                    for task in pending:
                        task.cancel()
                    if pending:
                        await asyncio.gather(*pending, return_exceptions=True)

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
    finally:
        if _live_socket_by_user.get(user_id) is websocket:
            _live_socket_by_user.pop(user_id, None)