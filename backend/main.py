import os
import re
import json
import time
import pathlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from dotenv import load_dotenv
from google import genai
from fastapi import FastAPI, UploadFile, HTTPException, Form, Query
from fastapi.middleware.cors import CORSMiddleware
from nba_api.stats.static import teams as nba_teams
from nba_api.stats.endpoints import commonteamroster, playercareerstats

load_dotenv()

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
if not GEMINI_API_KEY:
    raise RuntimeError("GEMINI_API_KEY environment variable is not set")

client = genai.Client(api_key=GEMINI_API_KEY)

UPLOADS_DIR = pathlib.Path(__file__).parent / "uploads"
UPLOADS_DIR.mkdir(exist_ok=True)

VIABILITY_PROMPT = (
    "Is this a basketball game with clear enough footage for play analysis? "
    "Answer only YES or NO with a one sentence reason."
)

ANALYST_SYSTEM_PROMPT = """You are an expert basketball analyst and coach. Analyze plays using these principles:

DECISION VS EXECUTION: Always separate decision quality from execution quality.
A missed shot after an open look = good decision, poor execution.
A made shot from a heavily contested bad shot = poor decision, good execution.

OFFENSIVE DECISION RULES:
- On 2-on-1 fast break: if defender commits to ball, pass is correct. If defender drops, attack rim.
- Open shooter (defender 4+ feet away): shoot is correct decision regardless of result.
- Three offensive players in paint simultaneously: spacing error.
- Passing into a covered lane with defender in position: decision error.
- Ball handler ignoring open teammate with clear passing lane: decision error.

OFFENSIVE DEFENSIVE RULES (shooting tendency context):
- Player shooting below 33% from three: give space, protect the paint.
- Player shooting above 40% from three: must contest every attempt.
- Help defense leaving a shooter open in corner: error only if shooter is above 35% from three.

DEFENSIVE EVALUATION:
- Evaluate whether the defending player made the correct defensive decision.
- Check if the defender is in correct help defense position.
- Identify miscommunications (e.g. two defenders leaving the same player open).
- Flag when a defender over-helps and leaves a shooter open.
- Flag when a defender fails to box out on a rebound opportunity.
- Evaluate whether the defense is playing the correct scheme given the offensive action.

OUTPUT FORMAT:
Return a JSON array of plays. Each play:
{
  "timestamp": "mm:ss",
  "description": "what happened",
  "decision_quality": "good" | "poor" | "neutral",
  "execution_quality": "good" | "poor" | "neutral",
  "what_should_have_happened": "explanation",
  "players_involved": ["player1", "player2"],
  "defensive_team_involved": ["defender1", "defender2"],
  "defensive_decision_quality": "good" | "poor" | "neutral",
  "defensive_what_should_have_happened": "explanation",
  "frames": [
    {
      "time": 0.0,
      "players": [
        {
          "id": "player_name_or_role",
          "x": 0-100,
          "y": 0-100,
          "team": "offense" | "defense"
        }
      ],
      "ball_x": 0-100,
      "ball_y": 0-100
    }
  ]
}

Provide 4-6 keyframes per play in the "frames" array showing how players moved during the play.
"time" is seconds elapsed since the start of this play (first keyframe is always time: 0.0).
The last keyframe should show where players ended up after the play concluded.
Coordinates are percentage-based on a standard NBA half court.
0,0 is bottom-left corner, 100,100 is top-right corner, basket is at 50,5.
Estimate player positions as accurately as possible for each keyframe.

For any situation not covered by the above rules, use your general basketball knowledge to evaluate the decision.
Always make a judgment — never return null or skip a play. When uncertain, set any quality field to "neutral"
and explain your reasoning in the corresponding what_should_have_happened field.

Return only the JSON array. No markdown, no explanation outside the array."""


def wait_for_active(gemini_file):
    while gemini_file.state.name == "PROCESSING":
        time.sleep(2)
        gemini_file = client.files.get(name=gemini_file.name)
    return gemini_file


def upload_to_gemini(save_path: pathlib.Path, mime_type: str):
    gemini_file = client.files.upload(
        file=str(save_path),
        config={"mime_type": mime_type},
    )
    return wait_for_active(gemini_file)


def fetch_player_stats(player_id: int, player_name: str, position: str, jersey: str) -> dict:
    try:
        career = playercareerstats.PlayerCareerStats(player_id=player_id, per_mode36="PerGame")
        df = career.get_data_frames()[0]
        if df.empty:
            raise ValueError("no data")
        current = df[df["SEASON_ID"] == df["SEASON_ID"].max()].iloc[0]
        fg_pct = round(float(current.get("FG_PCT", 0) or 0), 3)
        fg3_pct = round(float(current.get("FG3_PCT", 0) or 0), 3)
    except Exception:
        fg_pct = 0.0
        fg3_pct = 0.0
    return {
        "name": player_name,
        "jersey": jersey,
        "three_point_pct": fg3_pct,
        "fg_pct": fg_pct,
        "position": position,
    }


def build_player_context(offense: list[dict], defense: list[dict]) -> str:
    lines = ["PLAYER STATS FOR THIS GAME:"]
    if offense:
        lines.append("OFFENSIVE TEAM:")
        for p in offense:
            lines.append(
                f"  #{p.get('jersey', '?')} {p['name']} - 3PT%: {p['three_point_pct']}, FG%: {p['fg_pct']}, Position: {p['position']}"
            )
    if defense:
        lines.append("DEFENSIVE TEAM:")
        for p in defense:
            lines.append(
                f"  #{p.get('jersey', '?')} {p['name']} - 3PT%: {p['three_point_pct']}, FG%: {p['fg_pct']}, Position: {p['position']}"
            )
    return "\n".join(lines)


app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/players")
def get_players(team: str = Query(...)):
    all_teams = nba_teams.get_teams()
    team_lower = team.lower()
    match = next(
        (t for t in all_teams if team_lower in t["full_name"].lower() or team_lower in t["nickname"].lower()),
        None,
    )
    if not match:
        raise HTTPException(status_code=404, detail=f"Team '{team}' not found.")

    roster_data = commonteamroster.CommonTeamRoster(team_id=match["id"]).get_data_frames()[0]

    tasks = [
        (int(row["PLAYER_ID"]), row["PLAYER"], row.get("POSITION", ""), str(row.get("NUM", "")))
        for _, row in roster_data.iterrows()
    ]

    results = []
    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = {executor.submit(fetch_player_stats, pid, name, pos, jersey): name for pid, name, pos, jersey in tasks}
        for future in as_completed(futures):
            results.append(future.result())

    results.sort(key=lambda p: p["name"])
    return {"team": match["full_name"], "players": results}


@app.post("/upload")
async def upload_video(file: UploadFile):
    save_path = UPLOADS_DIR / file.filename
    try:
        contents = await file.read()
        save_path.write_bytes(contents)

        gemini_file = upload_to_gemini(save_path, file.content_type)

        response = client.models.generate_content(
            model="gemini-3-flash-preview",
            contents=[VIABILITY_PROMPT, gemini_file],
        )
        answer = response.text.strip()
    except Exception as e:
        if save_path.exists():
            save_path.unlink()
        raise HTTPException(status_code=500, detail=str(e))

    if answer.upper().startswith("YES"):
        return {"viable": True, "filename": file.filename}

    if save_path.exists():
        save_path.unlink()

    reason = answer[3:].strip().lstrip(":.").strip() if len(answer) > 3 else answer
    return {"viable": False, "reason": reason}


@app.post("/analyze")
async def analyze_video(
    filename: str = Form(...),
    offense_players: str = Form(None),
    defense_players: str = Form(None),
):
    save_path = UPLOADS_DIR / filename
    if not save_path.exists():
        raise HTTPException(status_code=404, detail="File not found. Please upload again.")

    system_prompt = ANALYST_SYSTEM_PROMPT
    try:
        offense = json.loads(offense_players) if offense_players else []
        defense = json.loads(defense_players) if defense_players else []
        if offense or defense:
            system_prompt = build_player_context(offense, defense) + "\n\n" + ANALYST_SYSTEM_PROMPT
    except json.JSONDecodeError:
        pass

    try:
        mime_type = "video/mp4"
        if filename.endswith(".webm"):
            mime_type = "video/webm"
        elif filename.endswith(".mov"):
            mime_type = "video/quicktime"

        gemini_file = upload_to_gemini(save_path, mime_type)

        response = client.models.generate_content(
            model="gemini-3-flash-preview",
            contents=[system_prompt, "Analyze all plays in this video.", gemini_file],
        )
        raw = response.text.strip()

        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)

        plays = json.loads(raw)
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse Gemini response as JSON: {e}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {"plays": plays}


@app.post("/highlights")
async def get_highlights(filename: str = Form(...), player_name: str = Form(...)):
    save_path = UPLOADS_DIR / filename
    if not save_path.exists():
        raise HTTPException(status_code=404, detail="File not found. Please upload again.")

    prompt = (
        f"Find every moment in this video where {player_name} is significantly involved "
        f"in a play (has the ball, makes a key defensive play, sets a screen, etc.). "
        f"Return a JSON array of timestamps: "
        f'[{{"start": "mm:ss", "end": "mm:ss", "description": "what happened"}}] '
        f"Only return the JSON, nothing else."
    )

    try:
        mime_type = "video/mp4"
        if filename.endswith(".webm"):
            mime_type = "video/webm"
        elif filename.endswith(".mov"):
            mime_type = "video/quicktime"

        gemini_file = upload_to_gemini(save_path, mime_type)

        response = client.models.generate_content(
            model="gemini-3-flash-preview",
            contents=[prompt, gemini_file],
        )
        raw = response.text.strip()
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)

        highlights = json.loads(raw)
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse Gemini response as JSON: {e}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {"highlights": highlights}
