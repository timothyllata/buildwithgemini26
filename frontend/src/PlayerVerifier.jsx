import { useState, useRef } from 'react'

const C = {
  surface: '#1f2937',
  border: '#374151',
  text: '#f9fafb',
  muted: '#9ca3af',
  orange: '#f97316',
  green: '#22c55e',
  red: '#ef4444',
}

function RosterDropdown({ value, onChange, roster }) {
  const [query, setQuery] = useState(value)
  const [open, setOpen] = useState(false)
  const filtered = roster.filter(p =>
    p.name.toLowerCase().includes(query.toLowerCase())
  ).slice(0, 10)

  function select(name) { setQuery(name); onChange(name); setOpen(false) }

  return (
    <div style={{ position: 'relative', flex: 1 }}>
      <input
        autoFocus
        type="text"
        placeholder="Search or type name..."
        value={query}
        onChange={e => { setQuery(e.target.value); onChange(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        style={{ width: '100%', boxSizing: 'border-box', fontSize: 13 }}
      />
      {open && filtered.length > 0 && (
        <ul style={{
          position: 'absolute', bottom: '100%', left: 0, right: 0, margin: 0,
          padding: 0, listStyle: 'none', background: '#0d1117',
          border: `1px solid ${C.border}`, borderRadius: 6,
          maxHeight: 160, overflowY: 'auto', zIndex: 50,
        }}>
          {filtered.map(p => (
            <li
              key={p.name}
              onMouseDown={() => select(p.name)}
              style={{ padding: '6px 12px', cursor: 'pointer', fontSize: 13, color: C.text }}
              onMouseEnter={e => e.target.style.background = C.border}
              onMouseLeave={e => e.target.style.background = 'transparent'}
            >
              #{p.jersey} {p.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function PlayerVerifier({ filename, roster, onConfirmed, onCancel }) {
  const [phase, setPhase] = useState('idle') // idle | loading | ready | done
  const [frameUrls, setFrameUrls] = useState([])
  const [frameIndex, setFrameIndex] = useState(0)
  const [imgLoaded, setImgLoaded] = useState(false)
  const [error, setError] = useState(null)
  // pins stored per frame: { [frameIndex]: [{x, y, name, jersey}] }
  const [pinsByFrame, setPinsByFrame] = useState({})
  const [pending, setPending] = useState(null)
  const [pendingName, setPendingName] = useState('')
  const imgRef = useRef(null)

  const currentPins = pinsByFrame[frameIndex] || []
  const totalFrames = frameUrls.length
  const isLastFrame = frameIndex === totalFrames - 1

  async function loadFrames() {
    setPhase('loading')
    setError(null)
    try {
      const fd = new FormData()
      fd.append('filename', filename)
      const res = await fetch('/api/extract-frames', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.detail || 'Frame extraction failed')
      setFrameUrls(d.frame_filenames.map(f => `/frames/${f}`))
      setFrameIndex(0)
      setPhase('ready')
    } catch (e) {
      setError(e.message)
      setPhase('idle')
    }
  }

  function handleImageClick(e) {
    if (pending) { setPending(null); return }
    const rect = imgRef.current.getBoundingClientRect()
    const x = ((e.clientX - rect.left) / rect.width) * 100
    const y = ((e.clientY - rect.top) / rect.height) * 100
    setPending({ x, y })
    setPendingName('')
    setPendingJersey('')
  }

  function addPin() {
    if (!pendingName.trim()) return
    setPinsByFrame(prev => ({
      ...prev,
      [frameIndex]: [...(prev[frameIndex] || []), {
        x: pending.x,
        y: pending.y,
        name: pendingName.trim(),
      }]
    }))
    setPending(null)
  }

  function removePin(i) {
    setPinsByFrame(prev => ({
      ...prev,
      [frameIndex]: (prev[frameIndex] || []).filter((_, idx) => idx !== i)
    }))
  }

  function advanceFrame() {
    setPending(null)
    setImgLoaded(false)
    setFrameIndex(i => i + 1)
  }

  async function handleConfirm() {
    // Deduplicate by name across all frames
    const seen = new Map()
    Object.values(pinsByFrame).flat().forEach(p => {
      if (!seen.has(p.name)) seen.set(p.name, p)
    })
    const confirmed = Array.from(seen.values()).map(p => ({
      player_id: 'unknown',
      confirmed_name: p.name,
    }))
    try {
      const fd = new FormData()
      fd.append('confirmed', JSON.stringify(confirmed))
      await fetch('/api/confirm-players', { method: 'POST', body: fd })
    } catch { /* non-fatal */ }
    onConfirmed(confirmed)
  }

  // ── Idle ──
  if (phase === 'idle') return (
    <div style={{ padding: 20, background: C.surface, borderRadius: 8, border: `1px solid ${C.border}` }}>
      {error && <p style={{ color: C.red, margin: '0 0 12px', fontSize: 13 }}>⚠ {error}</p>}
      <p style={{ margin: '0 0 6px', fontSize: 13, color: C.muted }}>
        Extract frames from your video and click each player to name them.
      </p>
      <p style={{ margin: '0 0 14px', fontSize: 12, color: C.muted }}>
        Tip: if players are too close to tell apart, label as many as you can identify by jersey number. Skip anyone truly unclear.
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={loadFrames} style={{ fontSize: 14, padding: '9px 20px' }}>Extract Frames</button>
        <button onClick={onCancel} style={{ background: 'transparent', border: `1px solid ${C.border}`, color: C.muted, fontSize: 13, padding: '9px 16px' }}>Cancel</button>
      </div>
    </div>
  )

  // ── Loading ──
  if (phase === 'loading') return (
    <div style={{ padding: 48, background: C.surface, borderRadius: 8, border: `1px solid ${C.border}`, textAlign: 'center' }}>
      <div style={{ fontSize: 36, marginBottom: 12 }}>🏀</div>
      <p style={{ color: C.muted, margin: 0 }}>Extracting frames...</p>
    </div>
  )

  // ── Ready: one frame at a time ──
  const frameUrl = frameUrls[frameIndex]

  return (
    <div>
      {/* Frame counter */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <p style={{ margin: 0, fontSize: 13, color: C.muted }}>
          Frame <strong style={{ color: C.text }}>{frameIndex + 1}</strong> of {totalFrames} — click players to name them
        </p>
        <p style={{ margin: 0, fontSize: 12, color: C.muted }}>
          {currentPins.length} labeled this frame
        </p>
      </div>

      {/* Frame + overlay */}
      <div style={{ position: 'relative', lineHeight: 0, borderRadius: 8, overflow: 'hidden', background: C.surface, cursor: 'crosshair' }}>
        {!imgLoaded && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 240 }}>
            <p style={{ color: C.muted, fontSize: 13, margin: 0 }}>Loading frame...</p>
          </div>
        )}
        <img
          ref={imgRef}
          src={frameUrl}
          alt={`Frame ${frameIndex + 1}`}
          onLoad={() => setImgLoaded(true)}
          onClick={handleImageClick}
          style={{ width: '100%', display: 'block', opacity: imgLoaded ? 1 : 0, transition: 'opacity 0.2s', userSelect: 'none' }}
        />

        {/* Pins for current frame only */}
        {currentPins.map((pin, i) => (
          <div
            key={i}
            onClick={e => { e.stopPropagation(); removePin(i) }}
            title="Click to remove"
            style={{
              position: 'absolute',
              left: `${pin.x}%`,
              top: `${pin.y}%`,
              transform: 'translate(-50%, -100%)',
              background: '#39ff14',
              color: '#000',
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 7px',
              borderRadius: 4,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              boxShadow: '0 0 8px #39ff14',
              zIndex: 10,
            }}
          >
            {pin.name}
          </div>
        ))}

        {/* Pending popup */}
        {pending && imgLoaded && (
          <div
            onClick={e => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: `${Math.min(pending.x, 70)}%`,
              top: `${Math.min(pending.y, 75)}%`,
              background: '#0d1117',
              border: `1px solid ${C.border}`,
              borderRadius: 8,
              padding: 12,
              width: 220,
              zIndex: 20,
              boxShadow: '0 4px 20px rgba(0,0,0,0.6)',
            }}
          >
            <p style={{ margin: '0 0 8px', fontSize: 12, color: C.muted }}>Who is this player?</p>
            {roster?.length > 0 ? (
              <RosterDropdown value={pendingName} onChange={setPendingName} roster={roster} />
            ) : (
              <input
                autoFocus
                type="text"
                placeholder="Player name"
                value={pendingName}
                onChange={e => setPendingName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addPin()}
                style={{ width: '100%', boxSizing: 'border-box', fontSize: 13 }}
              />
            )}
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <button onClick={addPin} disabled={!pendingName.trim()} style={{ flex: 1, fontSize: 12, padding: '6px 0' }}>
                Add
              </button>
              <button onClick={() => setPending(null)} style={{ flex: 1, fontSize: 12, padding: '6px 0', background: 'transparent', border: `1px solid ${C.border}`, color: C.muted }}>
                Skip
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Current frame pin list + navigation */}
      <div style={{ marginTop: 12, padding: 14, background: C.surface, borderRadius: 8, border: `1px solid ${C.border}` }}>
        {currentPins.length === 0 ? (
          <p style={{ margin: '0 0 12px', fontSize: 13, color: C.muted }}>
            No players labeled on this frame. Click players above, or continue to the next frame.
          </p>
        ) : (
          <div style={{ marginBottom: 12 }}>
            <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 600, color: C.text }}>
              {currentPins.length} labeled this frame:
            </p>
            {currentPins.map((pin, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.muted, marginBottom: 4 }}>
                <span style={{ color: C.orange }}>{pin.name}</span>
                <span onClick={() => removePin(i)} style={{ cursor: 'pointer', color: C.red, fontSize: 12 }}>remove</span>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {!isLastFrame ? (
            <button onClick={advanceFrame} style={{ fontSize: 14, padding: '9px 20px' }}>
              Next Frame →
            </button>
          ) : (
            <button onClick={handleConfirm} style={{ fontSize: 14, padding: '9px 20px' }}>
              {Object.values(pinsByFrame).flat().length > 0 ? 'Confirm & Continue' : 'Skip Identification'}
            </button>
          )}
          <button onClick={onCancel} style={{ background: 'transparent', border: `1px solid ${C.border}`, color: C.muted, fontSize: 13, padding: '9px 16px' }}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
