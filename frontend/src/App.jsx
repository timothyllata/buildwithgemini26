import { useState, useRef, useEffect } from 'react'
import CourtDiagram from './CourtDiagram.jsx'
import Spinner from './Spinner.jsx'
import PlayerVerifier from './PlayerVerifier.jsx'

const NBA_TEAMS = [
  'Atlanta Hawks', 'Boston Celtics', 'Brooklyn Nets', 'Charlotte Hornets',
  'Chicago Bulls', 'Cleveland Cavaliers', 'Dallas Mavericks', 'Denver Nuggets',
  'Detroit Pistons', 'Golden State Warriors', 'Houston Rockets', 'Indiana Pacers',
  'LA Clippers', 'Los Angeles Lakers', 'Memphis Grizzlies', 'Miami Heat',
  'Milwaukee Bucks', 'Minnesota Timberwolves', 'New Orleans Pelicans', 'New York Knicks',
  'Oklahoma City Thunder', 'Orlando Magic', 'Philadelphia 76ers', 'Phoenix Suns',
  'Portland Trail Blazers', 'Sacramento Kings', 'San Antonio Spurs', 'Toronto Raptors',
  'Utah Jazz', 'Washington Wizards',
]

const C = {
  bg: '#111827',
  surface: '#1f2937',
  border: '#374151',
  text: '#f9fafb',
  muted: '#9ca3af',
  orange: '#f97316',
  green: '#22c55e',
  red: '#ef4444',
  grey: '#6b7280',
}

const BADGE_STYLE = {
  good: { background: '#166534', color: '#86efac' },
  poor: { background: '#7f1d1d', color: '#fca5a5' },
  neutral: { background: '#374151', color: '#d1d5db' },
}

const BORDER_COLOR = { good: C.green, poor: C.red, neutral: C.grey }

function QualityBadge({ label, value }) {
  const style = BADGE_STYLE[value] ?? BADGE_STYLE.neutral
  return (
    <span style={{ ...style, padding: '2px 10px', borderRadius: 12, fontSize: 11, marginRight: 6, fontWeight: 600 }}>
      {label}: {value}
    </span>
  )
}

function StatTile({ label, value, color, small }) {
  return (
    <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 10, padding: '14px 16px' }}>
      <p style={{ fontSize: 11, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>{label}</p>
      <p style={{ fontSize: small ? 12 : 28, fontWeight: 700, color, lineHeight: 1.2 }}>{value}</p>
    </div>
  )
}

function AnalysisSummary({ plays }) {
  const total = plays.length

  const offGood = plays.filter(p => p.decision_quality === 'good').length
  const offDecided = offGood + plays.filter(p => p.decision_quality === 'poor').length

  const defGood = plays.filter(p => p.defensive_decision_quality === 'good').length
  const defDecided = defGood + plays.filter(p => p.defensive_decision_quality === 'poor').length

  const accuracy = (good, decided) =>
    decided > 0 ? `${Math.round((good / decided) * 100)}%` : 'N/A'

  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
        <StatTile label="Total Plays" value={total} color={C.orange} />
        <StatTile label="Off. Decision Accuracy" value={accuracy(offGood, offDecided)} color={C.green} />
        <StatTile label="Def. Decision Accuracy" value={accuracy(defGood, defDecided)} color={C.green} />
      </div>
    </div>
  )
}

function PlayCard({ play, videoRef, onUpdate }) {
  const borderColor = BORDER_COLOR[play.decision_quality] ?? C.grey
  const [mode, setMode] = useState(null) // null | 'correct' | 'ask'
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [answer, setAnswer] = useState(null)

  // Strip _roster before sending — it's frontend-only and not needed by the API
  function playPayload() {
    const { _roster, ...rest } = play
    return JSON.stringify(rest)
  }

  async function submitCorrection() {
    if (!draft.trim()) return
    setLoading(true); setError(null)
    try {
      const fd = new FormData()
      fd.append('play', playPayload())
      fd.append('correction', draft.trim())
      const res = await fetch('/api/correct-play', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Correction failed')
      onUpdate({ ...data.play, _roster: play._roster })
      setMode(null); setDraft('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function submitQuestion() {
    if (!draft.trim()) return
    setLoading(true); setError(null); setAnswer(null)
    try {
      const fd = new FormData()
      fd.append('play', playPayload())
      fd.append('question', draft.trim())
      const res = await fetch('/api/ask-play', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Question failed')
      setAnswer(data.answer)
      setDraft('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function applyAnswer() {
    if (!answer) return
    setLoading(true); setError(null)
    try {
      const fd = new FormData()
      fd.append('play', playPayload())
      fd.append('correction', answer)
      const res = await fetch('/api/correct-play', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Update failed')
      onUpdate({ ...data.play, _roster: play._roster })
      setMode(null); setDraft(''); setAnswer(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      background: C.surface, border: `1px solid ${C.border}`,
      borderLeft: `4px solid ${borderColor}`,
      borderRadius: 8, padding: 16, marginBottom: 12,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <span style={{ fontWeight: 700, fontSize: 13, color: C.orange }}>{play.timestamp}</span>
        <QualityBadge label="Decision" value={play.decision_quality} />
        <QualityBadge label="Execution" value={play.execution_quality} />
      </div>
      <p style={{ margin: '0 0 6px', fontWeight: 600, color: C.text }}>{play.description}</p>
      <p style={{ margin: '0 0 6px', fontSize: 13, color: C.muted }}>
        <strong style={{ color: C.text }}>Should have:</strong> {play.what_should_have_happened}
      </p>
      {play.players_involved?.length > 0 && (
        <p style={{ margin: '0 0 12px', fontSize: 12, color: C.muted }}>
          Offense: {play.players_involved.join(', ')}
        </p>
      )}

      <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Defense</span>
          <QualityBadge label="Decision" value={play.defensive_decision_quality} />
        </div>
        {play.defensive_what_should_have_happened && (
          <p style={{ margin: '0 0 6px', fontSize: 13, color: C.muted }}>
            <strong style={{ color: C.text }}>Should have:</strong> {play.defensive_what_should_have_happened}
          </p>
        )}
        {play.defensive_team_involved?.length > 0 && (
          <p style={{ margin: 0, fontSize: 12, color: C.muted }}>
            Defense: {play.defensive_team_involved.join(', ')}
          </p>
        )}
      </div>

      <CourtDiagram frames={play.frames} roster={play._roster} />

      {/* Correction / Q&A section */}
      <div style={{ marginTop: 12, borderTop: `1px solid ${C.border}`, paddingTop: 10 }}>
        {mode === null && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={() => { setMode('correct'); setDraft(''); setError(null); setAnswer(null) }}
              style={{ fontSize: 12, padding: '5px 12px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
            >
              ✎ Correct this play
            </button>
            <button
              onClick={() => { setMode('ask'); setDraft(''); setError(null); setAnswer(null) }}
              style={{ fontSize: 12, padding: '5px 12px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
            >
              ? Ask a question
            </button>
          </div>
        )}

        {mode === 'correct' && (
          <div>
            <p style={{ margin: '0 0 6px', fontSize: 12, color: C.muted }}>What actually happened?</p>
            <textarea
              autoFocus
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="e.g. That was Jose Alvarado driving, not Brunson. The pass went to the corner, not the paint."
              rows={3}
              style={{
                width: '100%', boxSizing: 'border-box', fontSize: 13,
                background: '#111827', border: `1px solid ${C.border}`,
                color: C.text, borderRadius: 6, padding: 10, resize: 'vertical',
              }}
            />
            {error && <p style={{ color: C.red, fontSize: 12, margin: '6px 0 0' }}>⚠ {error}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                onClick={submitCorrection}
                disabled={!draft.trim() || loading}
                style={{ fontSize: 12, padding: '6px 16px' }}
              >
                {loading ? <Spinner label="Re-analyzing..." /> : 'Submit & Re-analyze'}
              </button>
              <button
                onClick={() => { setMode(null); setDraft('') }}
                disabled={loading}
                style={{ fontSize: 12, padding: '6px 12px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {mode === 'ask' && (
          <div>
            <p style={{ margin: '0 0 6px', fontSize: 12, color: C.muted }}>Ask about this play:</p>
            <textarea
              autoFocus
              value={draft}
              onChange={e => setDraft(e.target.value)}
              placeholder="e.g. Why didn't the shooter pass to the corner instead?"
              rows={2}
              style={{
                width: '100%', boxSizing: 'border-box', fontSize: 13,
                background: '#111827', border: `1px solid ${C.border}`,
                color: C.text, borderRadius: 6, padding: 10, resize: 'vertical',
              }}
            />
            {error && <p style={{ color: C.red, fontSize: 12, margin: '6px 0 0' }}>⚠ {error}</p>}
            {answer && (
              <div style={{ margin: '8px 0 0', padding: 10, background: '#111827', border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 13, color: C.text, lineHeight: 1.5 }}>
                {answer}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button
                onClick={submitQuestion}
                disabled={!draft.trim() || loading}
                style={{ fontSize: 12, padding: '6px 16px' }}
              >
                {loading ? <Spinner label="Thinking..." /> : 'Ask'}
              </button>
              {answer && (
                <button
                  onClick={applyAnswer}
                  disabled={loading}
                  style={{ fontSize: 12, padding: '6px 16px' }}
                >
                  {loading ? <Spinner label="Updating..." /> : 'Apply to analysis'}
                </button>
              )}
              <button
                onClick={() => { setMode(null); setDraft(''); setAnswer(null) }}
                disabled={loading}
                style={{ fontSize: 12, padding: '6px 12px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function TeamDropdown({ value, onChange }) {
  const [query, setQuery] = useState(value || '')
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const filtered = NBA_TEAMS.filter(t => t.toLowerCase().includes(query.toLowerCase()))

  useEffect(() => {
    function handleClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  function select(team) { setQuery(team); onChange(team); setOpen(false) }

  return (
    <div ref={ref} style={{ position: 'relative', flex: 1 }}>
      <input
        type="text"
        placeholder="Search team..."
        value={query}
        onChange={(e) => { setQuery(e.target.value); onChange(''); setOpen(true) }}
        onFocus={() => setOpen(true)}
        style={{ width: '100%', boxSizing: 'border-box' }}
      />
      {open && filtered.length > 0 && (
        <ul style={{
          position: 'absolute', top: '100%', left: 0, right: 0, margin: 0,
          padding: 0, listStyle: 'none', background: C.surface, border: `1px solid ${C.border}`,
          borderRadius: 6, maxHeight: 200, overflowY: 'auto', zIndex: 10,
        }}>
          {filtered.map(team => (
            <li
              key={team}
              onMouseDown={() => select(team)}
              style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 13, color: C.text }}
              onMouseEnter={e => e.target.style.background = '#374151'}
              onMouseLeave={e => e.target.style.background = 'transparent'}
            >
              {team}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function RosterLoader({ label, onPlayersLoaded }) {
  const [selectedTeam, setSelectedTeam] = useState('')
  const [loading, setLoading] = useState(false)
  const [players, setPlayers] = useState(null)
  const [error, setError] = useState(null)

  async function handleLoad() {
    if (!selectedTeam) return
    setLoading(true); setError(null); setPlayers(null); onPlayersLoaded(null)
    try {
      const res = await fetch(`/api/players?team=${encodeURIComponent(selectedTeam)}`)
      const data = await res.json()
      if (!res.ok) { setError(data.detail || 'Failed to load roster.') }
      else { setPlayers(data); onPlayersLoaded(data.players) }
    } catch { setError('Failed to load roster.') }
    finally { setLoading(false) }
  }

  return (
    <div style={{ marginBottom: 12, padding: 14, background: C.surface, borderRadius: 8, border: `1px solid ${C.border}` }}>
      <p style={{ margin: '0 0 10px', fontWeight: 600, fontSize: 13 }}>
        {label} <span style={{ fontWeight: 400, color: C.muted }}>(optional)</span>
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <TeamDropdown value={selectedTeam} onChange={setSelectedTeam} />
        <button onClick={handleLoad} disabled={!selectedTeam || loading}>
          {loading ? <Spinner label="Loading..." /> : 'Load Roster'}
        </button>
      </div>
      {error && <p style={{ color: C.red, margin: 0, fontSize: 13 }}>{error}</p>}
      {players && (
        <div>
          <p style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600, color: C.orange }}>{players.team}</p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3 }}>
            {players.players.map((p) => (
              <div key={p.name} style={{ fontSize: 12, color: C.muted }}>
                <strong style={{ color: C.text }}>#{p.jersey} {p.name}</strong> ({p.position})
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function parseTs(ts) {
  if (!ts) return 0
  const parts = ts.split(':').map(Number)
  return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0]
}

function HighlightsPanel({ filename, videoRef }) {
  const [playerName, setPlayerName] = useState('')
  const [loading, setLoading] = useState(false)
  const [highlights, setHighlights] = useState(null)
  const [error, setError] = useState(null)

  async function handleGenerate() {
    if (!playerName.trim() || !filename) return
    setLoading(true); setHighlights(null); setError(null)
    const formData = new FormData()
    formData.append('filename', filename)
    formData.append('player_name', playerName.trim())
    try {
      const res = await fetch('/api/highlights', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) { setError(data.detail || 'Failed to generate highlights.') }
      else { setHighlights(data.highlights) }
    } catch { setError('Request failed. Please try again.') }
    finally { setLoading(false) }
  }

  function seekTo(ts) {
    if (!videoRef?.current) return
    videoRef.current.currentTime = parseTs(ts)
    videoRef.current.play()
  }

  return (
    <div style={{ marginTop: 12, padding: 12, background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8 }}>
      <p style={{ margin: '0 0 10px', fontWeight: 600, fontSize: 13, color: C.orange }}>🎯 Generate Highlights</p>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input
          type="text"
          placeholder="Player name"
          value={playerName}
          onChange={(e) => setPlayerName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleGenerate()}
          style={{ flex: 1, fontSize: 12 }}
        />
        <button onClick={handleGenerate} disabled={!playerName.trim() || loading} style={{ fontSize: 12, padding: '6px 10px' }}>
          {loading ? <Spinner /> : 'Find'}
        </button>
      </div>
      {error && <p style={{ color: C.red, fontSize: 12, margin: 0 }}>{error}</p>}
      {highlights?.length === 0 && (
        <p style={{ fontSize: 12, color: C.muted, margin: 0 }}>No highlights found for {playerName}.</p>
      )}
      {highlights?.map((h, i) => (
        <div
          key={i}
          onClick={() => seekTo(h.start)}
          style={{
            cursor: 'pointer', padding: '8px 10px', marginBottom: 6,
            background: '#111827', border: `1px solid ${C.border}`, borderRadius: 6,
          }}
          onMouseEnter={e => e.currentTarget.style.borderColor = C.orange}
          onMouseLeave={e => e.currentTarget.style.borderColor = C.border}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span style={{ fontWeight: 700, fontSize: 12, color: C.orange }}>{h.start}</span>
            <span style={{ fontSize: 11, color: C.muted }}>→ {h.end}</span>
          </div>
          <p style={{ margin: 0, fontSize: 11, color: C.muted }}>{h.description}</p>
        </div>
      ))}
    </div>
  )
}

function Navbar() {
  return (
    <nav style={{
      position: 'sticky', top: 0, zIndex: 50,
      background: '#0d1117', borderBottom: `1px solid ${C.border}`,
      padding: '0 24px', height: 56,
      display: 'flex', alignItems: 'center',
    }}>
      <span style={{ fontSize: 20, fontWeight: 800, color: C.orange, letterSpacing: '-0.02em' }}>
        🏀 BALLytics
      </span>
    </nav>
  )
}

const JERSEY_COLORS = ['White', 'Black', 'Red', 'Blue', 'Navy', 'Green', 'Yellow', 'Orange', 'Purple', 'Gold', 'Gray', 'Teal']

function ColorPicker({ label, value, onChange }) {
  return (
    <div>
      <p style={{ margin: '0 0 8px', fontSize: 12, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {JERSEY_COLORS.map(color => (
          <button
            key={color}
            onClick={() => onChange(color === value ? '' : color)}
            style={{
              fontSize: 12, padding: '5px 12px', borderRadius: 20,
              background: value === color ? C.orange : 'transparent',
              border: `1px solid ${value === color ? C.orange : C.border}`,
              color: value === color ? '#000' : C.muted,
              fontWeight: value === color ? 700 : 400,
              cursor: 'pointer',
            }}
          >
            {color}
          </button>
        ))}
      </div>
    </div>
  )
}

function App() {
  const videoRef = useRef(null)
  const [file, setFile] = useState(null)
  const [videoUrl, setVideoUrl] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [uploadResult, setUploadResult] = useState(null)
  const [plays, setPlays] = useState(null)
  const [error, setError] = useState(null)
  const [offensePlayers, setOffensePlayers] = useState(null)
  const [defensePlayers, setDefensePlayers] = useState(null)
  const [offenseColor, setOffenseColor] = useState('')
  const [defenseColor, setDefenseColor] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifiedPlayers, setVerifiedPlayers] = useState(null)

  async function handleUpload() {
    if (!file) return
    setUploading(true); setUploadResult(null); setPlays(null); setError(null)
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) { setError(data.detail || 'Server error.') }
      else if (!data.viable) { setError(data.reason) }
      else { setUploadResult(data) }
    } catch { setError('Upload failed. Please try again.') }
    finally { setUploading(false) }
  }

  async function handleAnalyze() {
    if (!uploadResult?.filename) return
    setAnalyzing(true); setPlays(null); setError(null); setVerifying(false)
    const verifiedAsRoster = (verifiedPlayers || []).map(p => ({
      name: p.confirmed_name, jersey: p.player_id, position: '', three_point_pct: 0, fg_pct: 0,
    }))
    const allRoster = [...(offensePlayers || []), ...(defensePlayers || []), ...verifiedAsRoster]
    const formData = new FormData()
    formData.append('filename', uploadResult.filename)
    if (offensePlayers?.length) formData.append('offense_players', JSON.stringify(offensePlayers))
    if (defensePlayers?.length) formData.append('defense_players', JSON.stringify(defensePlayers))
    if (offenseColor) formData.append('offense_color', offenseColor)
    if (defenseColor) formData.append('defense_color', defenseColor)
    try {
      const res = await fetch('/api/analyze', { method: 'POST', body: formData })
      const data = await res.json()
      if (!res.ok) { setError(data.detail || 'Analysis failed.') }
      else { setPlays(data.plays.map(p => ({ ...p, _roster: allRoster }))) }
    } catch { setError('Analysis failed. Please try again.') }
    finally { setAnalyzing(false) }
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg }}>
      <Navbar />

      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '32px 24px' }}>

        {/* Upload section */}
        <div style={{ marginBottom: 24, padding: 24, background: C.surface, borderRadius: 12, border: `1px solid ${C.border}` }}>
          <h2 style={{ margin: '0 0 16px', fontSize: 16, color: C.text }}>Upload Footage</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <input type="file" accept="video/*" onChange={(e) => {
              const f = e.target.files[0]
              setFile(f)
              setVideoUrl(f ? URL.createObjectURL(f) : null)
              setUploadResult(null); setPlays(null); setError(null)
              setOffenseColor(''); setDefenseColor('')
              setVerifiedPlayers(null); setVerifying(false)
            }} />
            <button onClick={handleUpload} disabled={!file || uploading || analyzing}>
              {uploading ? <Spinner label="Checking footage..." /> : 'Upload'}
            </button>
          </div>
          {error && (
            <p style={{ color: C.red, marginTop: 12, fontSize: 13 }}>⚠ {error}</p>
          )}
          {uploadResult?.viable && !plays && (
            <p style={{ color: C.green, marginTop: 12, fontSize: 13, fontWeight: 600 }}>
              ✓ Footage accepted. Ready for analysis.
            </p>
          )}
        </div>

        {/* Setup: roster + colors + verify + analyze */}
        {uploadResult?.viable && !plays && !verifying && (
          <div style={{ marginBottom: 24 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
              <RosterLoader label="Offensive team" onPlayersLoaded={setOffensePlayers} />
              <RosterLoader label="Defensive team" onPlayersLoaded={setDefensePlayers} />
            </div>

            <div style={{ padding: 16, background: C.surface, borderRadius: 8, border: `1px solid ${C.border}`, marginBottom: 16 }}>
              <p style={{ margin: '0 0 14px', fontWeight: 600, fontSize: 13, color: C.text }}>
                Jersey Colors <span style={{ fontWeight: 400, color: C.muted }}>(optional — helps identify teams)</span>
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <ColorPicker label="Offense wears" value={offenseColor} onChange={setOffenseColor} />
                <ColorPicker label="Defense wears" value={defenseColor} onChange={setDefenseColor} />
              </div>
              {offenseColor && defenseColor && (
                <p style={{ margin: '12px 0 0', fontSize: 12, color: C.green }}>
                  ✓ {offenseColor} = offense · {defenseColor} = defense
                </p>
              )}
            </div>

            {!verifiedPlayers ? (
              <div>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: C.muted }}>
                  Identify players before analyzing so the AI knows who is who.
                </p>
                <button onClick={() => setVerifying(true)} style={{ fontSize: 15, padding: '10px 28px' }}>
                  Identify Players
                </button>
              </div>
            ) : (
              <div>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: C.green, fontWeight: 600 }}>
                  ✓ {verifiedPlayers.length} player{verifiedPlayers.length !== 1 ? 's' : ''} identified
                </p>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <button onClick={handleAnalyze} disabled={analyzing} style={{ fontSize: 15, padding: '10px 28px' }}>
                    {analyzing ? <Spinner label="Analyzing footage... (this may take a minute)" /> : 'Analyze Footage'}
                  </button>
                  <button
                    onClick={() => setVerifying(true)}
                    disabled={analyzing}
                    style={{ fontSize: 13, padding: '10px 18px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
                  >
                    Re-identify Players
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Player verification */}
        {uploadResult?.viable && !plays && verifying && (
          <div style={{ marginBottom: 24 }}>
            <PlayerVerifier
              filename={uploadResult.filename}
              roster={[...(offensePlayers || []), ...(defensePlayers || [])]}
              onConfirmed={(confirmed) => { setVerifiedPlayers(confirmed); setVerifying(false) }}
              onCancel={() => setVerifying(false)}
            />
          </div>
        )}

        {/* Analysis results */}
        {plays && (
          <div>
            <AnalysisSummary plays={plays} />
            <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '0 0 320px', minWidth: 280, position: 'sticky', top: 72 }}>
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls
                  style={{ width: '100%', borderRadius: 10, background: '#000', display: 'block' }}
                />
                <HighlightsPanel filename={uploadResult?.filename} videoRef={videoRef} />
                <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                  <button
                    onClick={() => { setPlays(null); setVerifying(true) }}
                    style={{ fontSize: 12, padding: '7px 14px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
                  >
                    Re-verify Players
                  </button>
                  <button
                    onClick={() => { setPlays(null) }}
                    style={{ fontSize: 12, padding: '7px 14px', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}
                  >
                    Re-analyze
                  </button>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 0, maxHeight: 'calc(100vh - 120px)', overflowY: 'auto' }}>
                <h2 style={{ marginTop: 0, marginBottom: 16, fontSize: 16, color: C.text }}>
                  Play Analysis <span style={{ color: C.muted, fontWeight: 400 }}>({plays.length} plays)</span>
                </h2>
                {plays.map((play, i) => (
                  <PlayCard
                    key={i}
                    play={play}
                    videoRef={videoRef}
                    onUpdate={updated => setPlays(prev => prev.map((p, idx) => idx === i ? updated : p))}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default App
