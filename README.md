# BALLytics

AI-powered basketball film analysis. Upload game footage and get play-by-play breakdowns with decision quality ratings, court diagrams of ideal execution, and the ability to correct or question any play.

Built for the Google Gemini hackathon.

## Features

- **Film upload** — validates that footage is actual basketball before proceeding
- **Player identification** — extract frames, click players on the image to name them; verified names are enforced throughout the analysis
- **Jersey color tagging** — tell the AI which team wears which color to improve team assignment
- **NBA roster loading** — pull live rosters so you can search players by name during verification
- **Play-by-play analysis** — every significant play gets a timestamp, description, offensive and defensive decision ratings (good / poor / neutral), and a "what should have happened" explanation
- **Court diagrams** — animated half-court diagram showing ideal spacing and movement for each play
- **Highlight finder** — search for a player name to get every moment they're involved in the video
- **Play correction** — spotted a wrong read? Correct it and Gemini rewrites just that play
- **Play Q&A** — ask a question about any play and get an expert answer; optionally apply the insight to update the analysis

## Stack

| Layer | Tech |
|---|---|
| Backend | Python 3.11+, FastAPI, Uvicorn |
| AI | Google Gemini API (`google-genai` SDK) |
| Vision | OpenCV (frame extraction) |
| NBA data | `nba_api` |
| Frontend | React 18, Vite |

## Prerequisites

- Python 3.11+
- Node.js 18+
- A [Google AI Studio](https://aistudio.google.com) API key with access to `gemini-3.1-flash-lite-preview` and `gemini-3.1-flash-image-preview`

## Setup

### 1. Clone

```bash
git clone https://github.com/your-username/buildwithgemini26.git
cd buildwithgemini26
```

### 2. Backend

```bash
cd backend
pip install -r requirements.txt
```

Create a `.env` file in `/backend`:

```
GEMINI_API_KEY=your_api_key_here
```

Start the server:

```bash
uvicorn main:app --reload --port 8000
```

API runs at `http://localhost:8000`. Health check: `GET /health`

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

App runs at `http://localhost:5173`. All `/api/*` and `/frames/*` requests proxy to the backend.

## Usage

1. **Upload footage** — click Upload and select a video file (mp4, webm, mov). The AI checks that it's playable basketball footage before continuing.
2. **Load rosters (optional)** — search for the offensive and defensive NBA teams to load live rosters. Used as a searchable dropdown during player identification.
3. **Tag jersey colors (optional)** — select which color each team wears so the AI can better assign players to offense/defense.
4. **Identify players** — frames are extracted from the video. Click any player on the image, type or search their name, and pin them. Advance through frames. Confirm when done. Verified names are the only names the AI is allowed to use.
5. **Analyze** — Gemini watches the full video and returns a play list with timestamps, descriptions, decision/execution ratings, and court diagrams.
6. **Review plays** — each play card shows offensive and defensive evaluations. Click the court diagram to watch ideal execution animate.
7. **Find highlights** — type a player name in the Highlights panel to jump to every moment they appear.
8. **Correct or question** — on any play, use **Correct this play** to rewrite the analysis with what actually happened, or **Ask a question** to get an explanation. After asking, you can optionally apply the answer to update the analysis.

## Project Structure

```
buildwithgemini26/
├── backend/
│   ├── main.py              # FastAPI app — all endpoints
│   ├── requirements.txt
│   ├── .env                 # GEMINI_API_KEY (not committed)
│   └── uploads/             # Uploaded videos, extracted frames, player_map.json
│       └── frames/
└── frontend/
    ├── src/
    │   ├── App.jsx           # Main app, all UI components
    │   ├── PlayerVerifier.jsx # Click-to-identify player verification flow
    │   ├── CourtDiagram.jsx  # Animated half-court diagram
    │   └── Spinner.jsx
    ├── vite.config.js        # Dev proxy config
    └── package.json
```

## API Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/players?team=` | Load NBA roster with stats |
| POST | `/upload` | Upload video, validate it's basketball |
| POST | `/analyze` | Full play-by-play analysis |
| POST | `/extract-frames` | Extract frames from uploaded video |
| POST | `/identify-players` | Run Gemini vision on extracted frames |
| POST | `/confirm-players` | Save verified player identities |
| POST | `/correct-play` | Rewrite one play with user correction |
| POST | `/ask-play` | Answer a question about a play |
| POST | `/highlights` | Find timestamps for a specific player |
| GET | `/frames/<filename>` | Serve extracted frame images |
