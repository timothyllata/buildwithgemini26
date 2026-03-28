import os
import re
import json
import time
import base64
import pathlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from dotenv import load_dotenv
import cv2
from google import genai
from google.genai import types
from fastapi import FastAPI, UploadFile, HTTPException, Form, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from nba_api.stats.static import teams as nba_teams
from nba_api.stats.endpoints import commonteamroster, playercareerstats

load_dotenv()

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY")
if not GEMINI_API_KEY:
    raise RuntimeError("GEMINI_API_KEY environment variable is not set")

client = genai.Client(api_key=GEMINI_API_KEY)

UPLOADS_DIR = pathlib.Path(__file__).parent / "uploads"
UPLOADS_DIR.mkdir(exist_ok=True)
FRAMES_DIR = UPLOADS_DIR / "frames"
FRAMES_DIR.mkdir(exist_ok=True)
PLAYER_MAP_PATH = UPLOADS_DIR / "player_map.json"

IDENTIFY_PROMPT = """This is a frame from a basketball game.
List every player visible on court. For each player return their jersey number and name if readable.
Output ONLY a JSON array, no markdown, no explanation:
[{"player_id": "jersey number as string, or unknown", "name_guess": "full name if jersey is clearly readable, otherwise unknown"}]
Never guess a name unless you can clearly read the jersey number on their shirt.
Output only the JSON array."""

VIABILITY_PROMPT = (
    "Is this a basketball game with clear enough footage for play analysis? "
    "Answer only YES or NO with a one sentence reason."
)

ANALYST_SYSTEM_PROMPT = """You are an expert basketball analyst and coach. Analyze plays using these principles:

PLAY READING (do this first, before any evaluation):
1. Identify who has the ball at the start of the play.
2. Trace possession step by step — passes, drives, catches — before deciding what happened.
3. Determine the shot type (layup, floater, mid-range, three-pointer, dunk) based on where the shooter is when they release the ball, not where they started.
4. If the shot was blocked, note the block as the primary defensive event. Do not describe a blocked shot as a miss.
5. Do not assign a play to a player unless you can confirm they touched the ball.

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

TIMESTAMPS:
The "timestamp" field must reflect when the play occurs in the video file itself (measured from the start of the video, e.g. 0:03, 0:15), NOT the game clock shown on the scoreboard overlay. Ignore the on-screen game clock entirely.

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

Provide 4-6 keyframes per play in the "frames" array showing the CORRECT/IDEAL execution of the play — not what actually happened, but what should have happened.
"time" is seconds elapsed (first keyframe is always time: 0.0, last is when the ideal play would end).
Show correct spacing, movement, and positioning for the ideal outcome.
Coordinates are percentage-based on a standard NBA half court.
0,0 is bottom-left corner, 100,100 is top-right corner, basket is at 50,5.

For any situation not covered by the above rules, use your general basketball knowledge to evaluate the decision.
Always make a judgment — never return null or skip a play. When uncertain, set any quality field to "neutral"
and explain your reasoning in the corresponding what_should_have_happened field.

PLAYER IDENTIFICATION:
If you cannot clearly identify a player by jersey number or appearance, refer to them by role instead:
"ball handler", "weak side shooter", "rim runner", "help defender", etc. Never guess a name.
Only use a player's name if you can clearly read their jersey number and it matches the provided roster.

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


ROLE_KEYWORDS = {'ball handler', 'shooter', 'defender', 'runner', 'cutter', 'screener', 'unidentified'}


def scrub_unverified_names(plays: list, player_map: list) -> list:
    """Replace any player name Gemini invented that wasn't in the verified list."""
    verified = {e['confirmed_name'].lower(): e['confirmed_name'] for e in player_map}

    # Collect every name Gemini used across all plays
    gemini_names: set[str] = set()
    for play in plays:
        gemini_names.update(play.get('players_involved') or [])
        gemini_names.update(play.get('defensive_team_involved') or [])

    # Names that are not verified and not role descriptions
    unverified = {
        n for n in gemini_names
        if n.lower() not in verified
        and not any(kw in n.lower() for kw in ROLE_KEYWORDS)
        and n.strip()
    }

    def clean_name(name: str) -> str:
        return name if name.lower() in verified else 'unidentified player'

    def clean_text(text: str) -> str:
        if not text:
            return text
        for name in unverified:
            text = text.replace(name, 'unidentified player')
        return text

    result = []
    for play in plays:
        p = dict(play)
        p['players_involved'] = [clean_name(n) for n in (play.get('players_involved') or [])]
        p['defensive_team_involved'] = [clean_name(n) for n in (play.get('defensive_team_involved') or [])]
        p['description'] = clean_text(play.get('description', ''))
        p['what_should_have_happened'] = clean_text(play.get('what_should_have_happened', ''))
        p['defensive_what_should_have_happened'] = clean_text(play.get('defensive_what_should_have_happened', ''))
        result.append(p)
    return result


app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/frames", StaticFiles(directory=str(FRAMES_DIR)), name="frames")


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
    if PLAYER_MAP_PATH.exists():
        PLAYER_MAP_PATH.unlink()
    try:
        contents = await file.read()
        save_path.write_bytes(contents)

        gemini_file = upload_to_gemini(save_path, file.content_type)

        response = client.models.generate_content(
            model="gemini-3.1-flash-lite-preview",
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
    offense_color: str = Form(None),
    defense_color: str = Form(None),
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

    if offense_color or defense_color:
        color_lines = ["TEAM IDENTIFICATION BY JERSEY COLOR:"]
        if offense_color:
            color_lines.append(f"  The offensive team wears {offense_color} jerseys.")
        if defense_color:
            color_lines.append(f"  The defensive team wears {defense_color} jerseys.")
        color_lines.append("  Use jersey/uniform color to determine which team each player belongs to.")
        system_prompt = "\n".join(color_lines) + "\n\n" + system_prompt

    if PLAYER_MAP_PATH.exists():
        try:
            player_map = json.loads(PLAYER_MAP_PATH.read_text())
            lines = [
                "PLAYER IDENTITY RULES — STRICTLY ENFORCED:",
                "The user has manually verified the following players by watching the video.",
                "These are the ONLY real player names you are allowed to use in your analysis.",
            ]
            for entry in player_map:
                lines.append(f"  Jersey #{entry['player_id']} = {entry['confirmed_name']}")
            lines += [
                "",
                "HARD RULES:",
                "- NEVER use any player name that is not in the list above.",
                "- NEVER use names from your training data or knowledge of the teams.",
                "- If you cannot confirm who a player is from the list above, refer to them by role ONLY:",
                "  'ball handler', 'weak side shooter', 'help defender', 'rim runner', etc.",
                "- Violating these rules by naming an unverified player is a critical error.",
            ]
            system_prompt = "\n".join(lines) + "\n\n" + system_prompt
        except Exception:
            pass

    try:
        mime_type = "video/mp4"
        if filename.endswith(".webm"):
            mime_type = "video/webm"
        elif filename.endswith(".mov"):
            mime_type = "video/quicktime"

        gemini_file = upload_to_gemini(save_path, mime_type)

        response = client.models.generate_content(
            model="gemini-3.1-flash-lite-preview",
            contents=[system_prompt, "Analyze all plays in this video.", gemini_file],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
            ),
        )
        plays = json.loads(response.text)
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse Gemini response as JSON: {e}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    # Post-process: scrub any name Gemini invented that wasn't in the verified list
    if PLAYER_MAP_PATH.exists():
        try:
            player_map = json.loads(PLAYER_MAP_PATH.read_text())
            plays = scrub_unverified_names(plays, player_map)
        except Exception:
            pass

    return {"plays": plays}


@app.post("/correct-play")
async def correct_play(
    play: str = Form(...),
    correction: str = Form(...),
):
    original = json.loads(play)

    # Load verified player names if available
    player_context = ""
    if PLAYER_MAP_PATH.exists():
        try:
            player_map = json.loads(PLAYER_MAP_PATH.read_text())
            lines = ["Verified players:"]
            for e in player_map:
                lines.append(f"  Jersey #{e['player_id']} = {e['confirmed_name']}")
            player_context = "\n".join(lines) + "\n\n"
        except Exception:
            pass

    prompt = f"""{player_context}A basketball play was analyzed incorrectly. Here is the original (wrong) analysis:
{json.dumps(original, indent=2)}

The user has provided this correction:
\"{correction}\"

Revise the analysis to reflect what actually happened according to the user's correction.
Keep the same JSON structure and all fields. Update description, players_involved, defensive_team_involved, decision_quality, execution_quality, defensive_decision_quality, what_should_have_happened, defensive_what_should_have_happened, and frames to match the corrected version.
Only use player names from the verified players list above. Use role descriptions for anyone not verified.
Return ONLY the corrected JSON object, no explanation."""

    try:
        response = client.models.generate_content(
            model="gemini-3.1-flash-lite-preview",
            contents=[prompt],
            config=types.GenerateContentConfig(response_mime_type="application/json"),
        )
        corrected = json.loads(response.text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    # Scrub any unverified names from the corrected play too
    if PLAYER_MAP_PATH.exists():
        try:
            player_map = json.loads(PLAYER_MAP_PATH.read_text())
            corrected = scrub_unverified_names([corrected], player_map)[0]
        except Exception:
            pass

    return {"play": corrected}


@app.post("/ask-play")
async def ask_play(
    play: str = Form(...),
    question: str = Form(...),
):
    original = json.loads(play)

    player_context = ""
    if PLAYER_MAP_PATH.exists():
        try:
            player_map = json.loads(PLAYER_MAP_PATH.read_text())
            lines = ["Verified players:"]
            for e in player_map:
                lines.append(f"  Jersey #{e['player_id']} = {e['confirmed_name']}")
            player_context = "\n".join(lines) + "\n\n"
        except Exception:
            pass

    prompt = f"""{player_context}Here is an analyzed basketball play:
{json.dumps(original, indent=2)}

A user has a question about this play:
\"{question}\"

Answer the question concisely as an expert basketball analyst. Do not rewrite or change the analysis — just answer the question. Plain text only, no JSON."""

    try:
        response = client.models.generate_content(
            model="gemini-3.1-flash-lite-preview",
            contents=[prompt],
        )
        return {"answer": response.text.strip()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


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
            model="gemini-3.1-flash-lite-preview",
            contents=[prompt, gemini_file],
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
            ),
        )
        highlights = json.loads(response.text)
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse Gemini response as JSON: {e}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {"highlights": highlights}


@app.post("/extract-frames")
async def extract_frames(filename: str = Form(...)):
    save_path = UPLOADS_DIR / filename
    if not save_path.exists():
        raise HTTPException(status_code=404, detail="File not found. Please upload again.")

    cap = cv2.VideoCapture(str(save_path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    total_frames = cap.get(cv2.CAP_PROP_FRAME_COUNT)
    duration = total_frames / fps if fps > 0 else 0

    # Always extract at least 3 frames, up to 5 for longer clips
    num = max(3, min(5, int(duration / 3)))
    step = duration / (num + 1)
    timestamps = [max(0.1, step * (i + 1)) for i in range(num)]

    frame_filenames = []
    stem = pathlib.Path(filename).stem
    for ts in timestamps:
        cap.set(cv2.CAP_PROP_POS_MSEC, ts * 1000)
        ret, frame = cap.read()
        if ret:
            name = f"{stem}_{int(ts)}s.jpg"
            cv2.imwrite(str(FRAMES_DIR / name), frame)
            frame_filenames.append(name)
    cap.release()

    if not frame_filenames:
        raise HTTPException(status_code=500, detail="Failed to extract frames from video.")

    return {"frame_filenames": frame_filenames}


@app.post("/identify-players")
async def identify_players(frame_filenames: str = Form(...)):
    filenames = json.loads(frame_filenames)
    seen: dict[str, dict] = {}
    errors = []

    for frame_filename in filenames:
        frame_path = FRAMES_DIR / frame_filename
        if not frame_path.exists():
            errors.append(f"{frame_filename}: file not found")
            continue
        img_bytes = frame_path.read_bytes()
        try:
            response = client.models.generate_content(
                model="gemini-3.1-flash-image-preview",
                contents=[
                    IDENTIFY_PROMPT,
                    types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg"),
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                ),
            )
            raw = response.text.strip()
            try:
                players = json.loads(raw)
            except json.JSONDecodeError:
                m = re.search(r"\[.*?\]", raw, re.DOTALL)
                if not m:
                    raise
                players = json.loads(m.group(0))
            if not isinstance(players, list):
                players = [players]
            for p in players:
                key = f"{p.get('player_id', 'unknown')}_{p.get('team', '')}"
                if key not in seen:
                    p["frame_filename"] = frame_filename
                    seen[key] = p
        except Exception as e:
            errors.append(f"{frame_filename}: {e}")
            continue

    if not seen and errors:
        raise HTTPException(status_code=500, detail="; ".join(errors))

    return {"players": list(seen.values())}


@app.post("/confirm-players")
async def confirm_players(confirmed: str = Form(...)):
    player_map = json.loads(confirmed)
    PLAYER_MAP_PATH.write_text(json.dumps(player_map))
    return {"status": "ok", "count": len(player_map)}
