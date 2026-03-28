import { useState, useEffect, useRef } from 'react'

const W = 400
const H = 350
const PLAY_SPEED = 0.4 // 0.4x real speed so movement is easy to follow

function toSvg(cx, cy) {
  return { x: (cx / 100) * W, y: H - (cy / 100) * H }
}

function easeInOut(t) {
  return t * t * (3 - 2 * t)
}

function lerp(a, b, t) {
  return a + (b - a) * easeInOut(t)
}

function interpolateFrame(frames, relTime) {
  if (!frames?.length) return null
  if (relTime <= frames[0].time) return frames[0]
  if (relTime >= frames[frames.length - 1].time) return frames[frames.length - 1]

  const nextIdx = frames.findIndex(f => f.time > relTime)
  const prev = frames[nextIdx - 1]
  const next = frames[nextIdx]
  const t = (relTime - prev.time) / (next.time - prev.time)

  const players = prev.players.map((p, i) => {
    const np = next.players.find(q => q.id === p.id) ?? next.players[i]
    if (!np) return p
    return { ...p, x: lerp(p.x, np.x, t), y: lerp(p.y, np.y, t) }
  })

  return {
    players,
    ball_x: lerp(prev.ball_x, next.ball_x, t),
    ball_y: lerp(prev.ball_y, next.ball_y, t),
  }
}

function findJersey(playerId, roster) {
  if (!roster?.length || !playerId) return null
  const id = playerId.toLowerCase()
  const match = roster.find(p => {
    const name = p.name.toLowerCase()
    return name === id || name.includes(id) || id.includes(name.split(' ').pop())
  })
  return match?.jersey || null
}

function CourtMarkings() {
  const paintLeft = toSvg(31, 0)
  const paintRight = toSvg(69, 26)
  const ftCenter = toSvg(50, 26)
  const arcRadius = H * 0.506
  const basket = toSvg(50, 5)

  return (
    <g>
      <rect x={0} y={0} width={W} height={H} fill="#f5e6c8" />
      <rect x={1} y={1} width={W - 2} height={H - 2} fill="none" stroke="#8B6914" strokeWidth={2} />
      <rect
        x={paintLeft.x} y={paintRight.y}
        width={paintRight.x - paintLeft.x} height={H - paintRight.y}
        fill="#e8d5a3" stroke="#8B6914" strokeWidth={1.5}
      />
      <path d={`M ${ftCenter.x - 60} ${ftCenter.y} A 60 60 0 0 1 ${ftCenter.x + 60} ${ftCenter.y}`}
        fill="none" stroke="#8B6914" strokeWidth={1.5} />
      <path d={`M ${ftCenter.x - 60} ${ftCenter.y} A 60 60 0 0 0 ${ftCenter.x + 60} ${ftCenter.y}`}
        fill="none" stroke="#8B6914" strokeWidth={1.5} strokeDasharray="6 4" />
      <line x1={12} y1={H} x2={12} y2={H - 49} stroke="#8B6914" strokeWidth={1.5} />
      <line x1={W - 12} y1={H} x2={W - 12} y2={H - 49} stroke="#8B6914" strokeWidth={1.5} />
      <path d={`M 12 ${H - 49} A ${arcRadius} ${arcRadius} 0 0 1 ${W - 12} ${H - 49}`}
        fill="none" stroke="#8B6914" strokeWidth={1.5} />
      <path d={`M ${basket.x - 24} ${basket.y} A 24 24 0 0 1 ${basket.x + 24} ${basket.y}`}
        fill="none" stroke="#8B6914" strokeWidth={1.5} />
      <line x1={basket.x - 24} y1={basket.y + 8} x2={basket.x + 24} y2={basket.y + 8}
        stroke="#8B6914" strokeWidth={3} />
      <circle cx={basket.x} cy={basket.y} r={10} fill="none" stroke="#e05c00" strokeWidth={2} />
    </g>
  )
}

function PlayerDot({ player, number, roster }) {
  const pos = toSvg(player.x, player.y)
  const color = player.team === 'offense' ? '#2563eb' : '#dc2626'
  const jersey = findJersey(player.id, roster)
  const label = jersey != null ? jersey : number

  return (
    <g style={{ cursor: 'pointer' }}>
      <circle cx={pos.x} cy={pos.y} r={14} fill={color} fillOpacity={0.85} />
      <text x={pos.x} y={pos.y + 1} textAnchor="middle" dominantBaseline="middle"
        fill="#fff" fontSize={10} fontWeight="bold">
        {label}
      </text>
      <title>{player.id || 'Unknown'}</title>
    </g>
  )
}

export default function CourtDiagram({ frames, roster }) {
  const [currentFrame, setCurrentFrame] = useState(null)
  const animRef = useRef(null)
  const startRef = useRef(null)

  useEffect(() => {
    if (!frames?.length) return
    setCurrentFrame(frames[0])

    const duration = frames[frames.length - 1].time
    if (duration <= 0) return

    startRef.current = null

    function animate(timestamp) {
      if (!startRef.current) startRef.current = timestamp
      const elapsed = (timestamp - startRef.current) / 1000
      const playTime = (elapsed * PLAY_SPEED) % duration
      setCurrentFrame(interpolateFrame(frames, playTime))
      animRef.current = requestAnimationFrame(animate)
    }

    animRef.current = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(animRef.current)
  }, [frames])

  if (!currentFrame) return null

  const { players: allPlayers = [], ball_x, ball_y } = currentFrame
  const players = allPlayers.filter(p => p.team === 'offense')
  const ball = (ball_x != null && ball_y != null) ? toSvg(ball_x, ball_y) : null

  return (
    <div style={{ marginTop: 14 }}>
      <p style={{ margin: '0 0 6px', fontSize: 11, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Correct Move
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        style={{ maxWidth: 400, display: 'block', borderRadius: 6, border: '1px solid #e5e7eb' }}
      >
        <CourtMarkings />
        {players.map((p, i) => (
          <PlayerDot key={p.id ?? i} player={p} number={i + 1} roster={roster} />
        ))}
        {ball && (
          <circle cx={ball.x} cy={ball.y} r={8} fill="#f97316" stroke="#c2410c" strokeWidth={1.5} />
        )}
      </svg>
      <div style={{ display: 'flex', gap: 16, marginTop: 6, fontSize: 12, color: '#6b7280' }}>
        <span><span style={{ color: '#2563eb' }}>●</span> Offense</span>
        <span><span style={{ color: '#f97316' }}>●</span> Ball</span>
      </div>
    </div>
  )
}
