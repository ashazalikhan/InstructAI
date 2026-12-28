# InstructAI

**Is it your wifi or your provider?** InstructAI is a phone web page that finds out, shows its evidence, and writes the fault report to send to your provider. If you need a hand, ARIA, a voice assistant, looks at your router through the camera and helps you one step at a time.

There is no app to install and no signup.

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/start.png" width="240" alt="Start screen. A white half says: Is it your wifi. A black half says: or your provider?"></td>
    <td align="center"><img src="docs/screenshots/question.png" width="240" alt="Question screen asking: Are you on your home wifi?"></td>
    <td align="center"><img src="docs/screenshots/checking.png" width="240" alt="Checking screen with three tests ticking off"></td>
  </tr>
  <tr>
    <td align="center">1. Start</td>
    <td align="center">2. One question</td>
    <td align="center">3. The tests run</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/result-provider.png" width="240" alt="Result screen saying the internet connection looks down, usually the provider's side"></td>
    <td align="center"><img src="docs/screenshots/report.png" width="240" alt="Fault report with the test results, ready to send"></td>
    <td align="center"><img src="docs/screenshots/before-call.png" width="240" alt="Privacy note shown before a call with ARIA starts"></td>
  </tr>
  <tr>
    <td align="center">4. The answer</td>
    <td align="center">5. A report to send</td>
    <td align="center">6. Before a call with ARIA</td>
  </tr>
</table>

<sub>Screenshots of the app itself. The broken connection in 4 and 5 was simulated, so the fault could be shown on demand.</sub>

## The main idea

**The browser measures. A plain table decides. The AI only explains.**

An AI model can sound sure and be wrong, and a wrong answer here sends someone to argue with their provider for nothing. So the model never makes the diagnosis. It is given the result and helps the person act on it.

```mermaid
flowchart LR
    A[Tests in the phone's browser] --> B[Verdict table]
    B --> C[Answer on screen]
    B --> D[Report for the provider]
    B -->|result code only| E[Backend]
    E <-->|voice and video| F[ARIA on Gemini Live]
```

## How it finds the fault

| Test | How it works |
|---|---|
| Internet | Reaches `1.1.1.1` and `8.8.8.8` by number, so it works even when website names don't |
| Website names (DNS) | Looks up a new made-up name each time, so the phone can't answer from memory |
| Speed | Downloads a 1MB file three times and takes the middle result |
| Router | Only if the internet fails: tries three common home router addresses |

When there is no internet, it also asks if a light on the router is red. When the speed is slow, it asks if you are next to the router. These are the main results:

| What it sees | What it says |
|---|---|
| No internet, and the router answers or shows a red light | The connection looks down, usually the provider's side |
| No internet, and nothing else to go on | It can't tell why yet |
| Internet works, names don't | It's having trouble finding websites |
| Slow away from the router, then fast next to it | The wifi isn't reaching you well |
| Slow even next to the router | Weak wifi probably isn't the cause |
| Phone is on mobile data | The home internet wasn't checked |
| Everything works | No problem right now |

The full table is in [`verdict.ts`](instructai/web-app/src/utils/verdict.ts), and every row has a test.

### When it isn't sure, it says so

- A silent router is reported as "couldn't test", never "failed". The browser may simply have blocked the request.
- If it can't confirm which network the phone is on, the report says so, and it won't blame the line unless a router light is red.
- If the phone locks or you switch apps partway through, that test runs again when you come back. A cut-off test is never counted as a fault.
- Speed is given as a range, such as "2 to 10 Mbps". A 1MB file is too small for an exact number.

## Talking to ARIA

ARIA gets the result before the call starts. She introduces herself, says what was found, and gives one step at a time. Hold the button to speak.

- Refuse the camera and the call carries on by voice.
- Her instructions tell her to refuse risky steps, such as a factory reset or changing the wifi password or provider login.
- Calls need no login, so the backend limits them: 3 minutes each, 5 at once, and 5 an hour from one internet connection, one at a time. Reconnecting after a drop carries on the same call.

## Privacy

- Reports stay on your phone, and only the last five are kept. A report goes nowhere unless you copy it and send it yourself.
- During a call, your camera and voice go to Google's Gemini API, along with the result of the check. The app tells you about the camera and voice before they start, and asks you to cover any password on the router.

## Built with

| Part | Tools | Hosted on |
|---|---|---|
| Web app | Next.js, React, TypeScript, Tailwind CSS | Vercel |
| Backend | Python, FastAPI, WebSockets | Render |
| Voice and video | Gemini Live API | Google |

```
instructai/
  web-app/
    src/app/page.tsx          the home page, from first question to result
    src/components/           the split screen, report, ARIA panel and call screen
    src/utils/checks.ts       the four tests
    src/utils/verdict.ts      the verdict table
    src/utils/report.ts       the report text, and saving it on the phone
  backend/
    main.py                   call limits, ARIA's instructions, link to Gemini
supabase/                     database for the older technician pages
```

InstructAI began as a tool for IT technicians. Those pages still exist at `/tech` and `/admin`, and they are the only part that uses Supabase.

## Run it on your computer

You need Node.js 22.6 or newer. For calls with ARIA you also need Python 3.11 or newer and a [Gemini API key](https://aistudio.google.com/apikey).

**Web app**

```bash
cd instructai/web-app
npm install
cp .env.local.example .env.local
npm run dev
```

Open http://localhost:3000. The wifi check works straight away. The Supabase values only matter for the technician pages.

**Backend, for calls with ARIA**

```bash
cd instructai/backend
python -m venv venv
source venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
```

Fill in `.env`:

```
GEMINI_API_KEY=your_key
ALLOWED_ORIGINS=http://localhost:3000
```

Then start it:

```bash
uvicorn main:app --port 8000
```

Phones only allow the camera and microphone on `https://` pages, so to try a call on a phone, use a deployed version.

**Tests**

```bash
cd instructai/web-app
npm test
```

## Deploy

Pushing to `main` deploys both parts.

| Where | Setting | Value |
|---|---|---|
| Vercel | `NEXT_PUBLIC_BACKEND_WS_URL` | `wss://your-backend/ws` |
| Vercel | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | From your Supabase project |
| Render | `GEMINI_API_KEY` | Your Gemini key |
| Render | `ALLOWED_ORIGINS` | The web app's address, with no slash at the end. Separate several with commas. |
| Vercel and Render | `RELAY_SECRET` | The same long random text in both. Some mobile networks block Render's address, so those calls go through the web app. Without this they all share one call limit. |
| Render (optional) | `MAX_CALLS_AT_ONCE` | Calls at the same time, 5 if not set |
| Render (optional) | `MAX_CALLS_AT_ONCE_PER_ADDRESS` | Calls at the same time from one internet connection, 1 if not set |
| Render (optional) | `MAX_CALLS_PER_ADDRESS` | Calls an hour from one internet connection, 5 if not set |

Render's start command is `uvicorn main:app --host 0.0.0.0 --port 10000`. Keep it to one server process, because the call limits are held in memory.

## Limits

- So far it has been tested in a browser with simulated networks and a stand-in for Gemini. Tests on real phones and routers come next.
- A browser can't read wifi signal strength or the router's own settings, so weak wifi is worked out by testing in two places.
- iPhones don't tell a web page whether it is on wifi or mobile data, so there the app goes by your answer.
- On Render's free plan the backend sleeps when idle, so the first call can take up to a minute to connect.
