# 🌾 Kisan Saathi (کسان ساتھی)

**An AI agent team that helps Pakistani farmers diagnose crop problems by voice and photo, in Urdu.**

Built for the **DevFest Pakistan 2026 Buildathon** (Theme: *Agents of Change*) by **Changes Agent**.

- 🔗 **Live app:** https://kisan-saathi-eosin.vercel.app
- 🎥 **Demo video:** https://drive.google.com/file/d/1n0nKJ6zuXP_IrFvkLELThQycyLBPDiVW/view?usp=drivesdk
- 💻 **Repository:** https://github.com/nazeer-ahmed-cs/Kisan-Saathi

---

## The problem

Most small farmers in Sindh and Punjab have no quick access to an agriculture expert. When a crop shows spots, yellowing or pests, the usual options are slow and costly:

- travelling to an agriculture officer or a mandi shop and waiting,
- relying on a shopkeeper who sells pesticide, which can mean the wrong product or wrong timing,
- guessing, and losing part of the harvest.

Many farmers also find it hard to read or type, so text-based apps don't work for them.

## Our solution

Kisan Saathi replaces that slow, manual process with a team of AI agents. The farmer **speaks a question in Urdu (or English) and optionally uploads a photo of the crop**. The agents look at the photo, check local weather and mandi prices, and reply with simple, safe advice, **in written and spoken Urdu**.

Supported crops: **Wheat, Cotton, Rice, Mango.**

## How the agents work

Agents do the real work at the core of the app. A request flows through a small multi-agent pipeline:

```
Farmer (voice / text + photo)
        │
        ▼
   ┌──────────┐
   │  Router  │  decides which agents are needed
   └────┬─────┘
        ├───────────────┬───────────────┐   (run in parallel)
        ▼               ▼               ▼
 ┌─────────────┐ ┌───────────────┐ ┌─────────────┐
 │ Crop Doctor │ │Field Conditions│ │   Market    │
 │ (Gemini     │ │ (weather +     │ │  (mandi     │
 │  vision)    │ │  spray rules)  │ │   prices)   │
 └──────┬──────┘ └───────┬───────┘ └──────┬──────┘
        └───────────────┬┴────────────────┘
                        ▼
                 ┌─────────────┐
                 │   Advisor   │  writes the final reply in simple Urdu
                 └──────┬──────┘
                        ▼
                 ┌─────────────┐
                 │   Checker   │  reviews for contradictions and unsafe advice
                 └──────┬──────┘
                        ▼
        Written Urdu reply + spoken reply (Play Reply)
```

| Agent | What it does |
|---|---|
| **Router** | Understands the question and decides which agents to call, so only needed work runs. |
| **Crop Doctor** | Uses Gemini vision on the crop photo to identify the crop, likely problem, symptoms, confidence, and whether an expert is needed. Refuses to guess when the crop is unsupported or the photo is unclear. |
| **Field Conditions** | Fetches the 3-day forecast from Open-Meteo and applies rules for rain, wind and temperature to give spray and irrigation timing advice. |
| **Market** | Shows the latest mandi price and trend for the farmer's crop. |
| **Advisor** | Merges all results into a short, simple Urdu reply: what is wrong, what to do, and when. |
| **Checker** | Reviews the draft for contradictions (for example, advising a spray when heavy rain is forecast), unsafe advice, and overconfidence, and rewrites it if needed. |

### Safety by design

- **No pesticide dosages.** The app names only the *type* of treatment and tells the farmer to confirm with a local agriculture officer.
- **Confidence is shown**, and low-confidence results trigger a "consult your local agriculture officer" notice.
- **Unsupported crops are handled honestly**: the app explains which crops it supports and asks for a clearer photo instead of guessing.
- **Weather outages are handled**: if live weather is unavailable, the advisor says so and gives no spray or irrigation timing advice.

### Transparency: "How Kisan Saathi decided"

Every result includes a collapsible trace showing which agents ran, what each produced, how long each step took, and which model was used. This makes the agents' work visible and checkable.

## Features

- 🎙️ **Voice questions in Urdu or English**, transcribed by Gemini and editable before sending
- 📷 **Crop photo diagnosis** with automatic client-side image compression
- 🌦️ **3-day weather advisory** for the farmer's location (default: Sukkur, Sindh)
- 💰 **Mandi price cards** with trend indicators
- 🔊 **Spoken Urdu reply** (Play Reply button)
- 🌐 **Urdu / English / Both** language toggle
- 🗂️ **Consultation history** saved per farmer in Firestore (Google sign-in or guest/anonymous mode)
- 📡 **Live voice advisor** (Gemini Live) with mic control and safe, short Urdu/English guidance
- 🔁 **Resilient to load**: retries with backoff, per-call timeouts, an overall time cap, automatic failover across Gemini models, and safe rule-based fallbacks so a busy model never blocks the farmer

## Tech stack

- **AI:** Google Gemini API (audio understanding, vision, reasoning, function-style agent calls), with a lightweight Flash-Lite model for the router, checker and fallback
- **Frontend:** React + Vite + TypeScript + Tailwind CSS
- **Backend:** Node.js server with an agent orchestrator (`server/agents/orchestrator.ts`), exposed as `/api/*` endpoints
- **Database and auth:** Firebase Firestore and Firebase Authentication (anonymous and Google sign-in)
- **Weather:** Open-Meteo API (free, no key)
- **Built with:** Google AI Studio (Build mode) and deployed on Vercel

## Google Cloud credits usage

Google Cloud credits were redeemed and used for **Gemini API calls** (audio transcription, crop-photo analysis, agent reasoning and Urdu response generation). Redemption and usage screenshots are in [`/credits-proof`](./credits-proof). Add the final screenshots there before submitting.

## Run it locally

**Prerequisites:** Node.js 20+, a Gemini API key, and a Firebase project.

```bash
git clone https://github.com/nazeer-ahmed-cs/Kisan-Saathi.git
cd kisan-saathi
npm install
cp .env.example .env     # then fill in the values below
npm run dev
```

Environment variables:

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Gemini API key (kept server-side only) |
| Firebase config | Firebase web app settings (API key, project ID, auth domain, app ID) |

Firebase setup:
1. Enable **Authentication > Anonymous** and **Google** sign-in.
2. Create a **Firestore** database and publish `firestore.rules`.
3. Create a composite index on `consultations`: `userId` (ascending) + `createdAt` (descending).
4. Add your deployed domain under Authentication > Settings > Authorized domains.

Useful scripts:

```bash
npm run lint     # type check
npm run build    # production build
```

## Project structure

```
server/agents/        Agent orchestrator, crop doctor, advisor, checker, weather, market
src/components/       UI: diagnosis form, result card, trace panel, history, price cards
data/prices.json      Sample mandi price data
firestore.rules       Per-user Firestore security rules
```

## Honest limitations

- **Four crops only** (Wheat, Cotton, Rice, Mango), with advice that is general, not a lab diagnosis.
- **Mandi prices are a sample dataset**, not a live market feed, because no reliable public API exists for Pakistani mandi rates.
- **Urdu is the focus.** Sindhi and other regional languages are not supported yet.
- **Response time depends on Gemini load.** Under heavy usage the app falls back to a lighter model and may be less detailed.
- The app is a decision aid and **does not replace an agriculture officer.**

## What's next

- local language voice support
- Live mandi price integration
- More crops and a larger, locally collected set of disease photos
- WhatsApp channel so farmers can send a voice note and photo without installing anything
- Offline-friendly mode for low-connectivity areas

## Team

| Name | Role |
|---|---|
| Nazeer Ahmed | Team lead, full-stack and AI agents |

Built for DevFest Pakistan 2026 Buildathon, organised by Google Developer Group Live Pakistan.
