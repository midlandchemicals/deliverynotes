'use client'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { prettyDate, fmt } from '@/lib/calc'
import { ok, toast, toastError } from '@/lib/notify'
import { useIsAdmin } from '@/app/(app)/PricingGuard'
import { byMonth, noteNet, noteLines, customerNameOf, loadReportNotes } from '@/lib/reports'
import { generateCommissionPDF } from '@/lib/pdf'
import MonthPicker from '../MonthPicker'

// Elite Farm commission is recorded per ORDER. Every Velcourt order, and every
// order for a customer marked Elite Farm, goes on automatically; a customer can
// also be set to be asked on each order. The decision and the agreed rate are
// both saved on the order, so the statement is the same every time it's run.
const GROUP = 'Elite Farm'
const RATES = [10, 15]
const money = (n) => '£' + (Math.round((n || 0) * 100) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function EliteFarmPage() {
  const supabase = createClient()
  const router = useRouter()
  const isAdmin = useIsAdmin()
  const [notes, setNotes] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [orphaned, setOrphaned] = useState(0)
  const [duplicates, setDuplicates] = useState(0)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [customers, setCustomers] = useState([])
  const [letterheads, setLetterheads] = useState([])
  const [current, setCurrent] = useState('')
  const [extra, setExtra] = useState(new Set())
  const [showSettings, setShowSettings] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    (async () => {
      const [n, c, lh] = await Promise.all([
        loadReportNotes(supabase),
        supabase.from('customers').select('id, name, commission_group, commission_ask').order('name'),
        // Logos are fetched for the one letterhead we print on, at that moment.
        supabase.from('letterheads').select('id, name, company, color, address, footer').order('name'),
      ])
      if (n.error) { setLoadError(n.error); toastError('Could not load delivery notes'); setNotes([]); return }
      setNotes(n.notes)
      setOrphaned(n.orphaned || 0)
      setDuplicates(n.duplicates || 0)
      setNeedsMigration(n.commissionColumns === false || !!c.error)
      setCustomers(c.data || [])
      setLetterheads(lh.data || [])
    })()
  }, [])

  const groupNotes = useMemo(() => (notes || []).filter((n) => n.commissionGroup === GROUP), [notes])
  const months = useMemo(() => byMonth(groupNotes), [groupNotes])
  useEffect(() => { if (!current && months.length) setCurrent(months[0].key) }, [months, current])

  const rateFor = (n) => n.commissionRate || null
  const monthCommission = (m) => m.notes.reduce((a, n) => a + (rateFor(n) ? (noteNet(n) * rateFor(n)) / 100 : 0), 0)
  const monthUnrated = (m) => m.notes.filter((n) => !rateFor(n)).length
  const chosen = useMemo(() => {
    const keys = [current, ...extra].filter(Boolean)
    // Oldest first: a multi-month report reads forwards through the year.
    return months.filter((m) => keys.includes(m.key)).slice().sort((a, b) => (a.key < b.key ? -1 : 1))
  }, [months, current, extra])
  const missingRate = chosen.filter((m) => monthUnrated(m) > 0)
  const month = months.find((m) => m.key === current)

  // The agreed rate is saved on the order — ticking the same rate again clears it.
  async function setRate(n, r) {
    const next = n.commissionRate === r ? null : r
    const res = await supabase.from('orders').update({ commission_rate: next }).eq('id', n.order_id)
    if (!ok(res, 'saving the commission rate')) return
    setNotes((list) => list.map((x) => (x.order_id === n.order_id ? { ...x, commissionRate: next } : x)))
  }

  // Take an order off the statement — e.g. a back-filled Velcourt order that
  // wasn't an Elite Farm one. Recorded as 'none' so it is never re-added.
  async function removeFromStatement(n) {
    if (!confirm(`Take ${n.doc_no} (${customerNameOf(n)}) off the ${GROUP} commission statement?\n\nIt will be recorded as not an ${GROUP} order. You can change it back from the order page.`)) return
    const res = await supabase.from('orders').update({ commission_group: 'none', commission_rate: null }).eq('id', n.order_id)
    if (!ok(res, 'updating the order')) return
    setNotes((list) => list.map((x) => (x.order_id === n.order_id ? { ...x, commissionGroup: 'none', commissionRate: null } : x)))
    toast(`${n.doc_no} taken off the statement`)
  }

  // Per-customer setting: every order counts, ask on each order, or never.
  const modeOf = (c) => ((c.commission_group || '').trim().toLowerCase() === GROUP.toLowerCase() ? 'always' : c.commission_ask ? 'ask' : 'never')
  async function setMode(c, mode) {
    const patch = { commission_group: mode === 'always' ? GROUP : '', commission_ask: mode === 'ask' }
    setBusy(true)
    const res = await supabase.from('customers').update(patch).eq('id', c.id)
    setBusy(false)
    if (!ok(res, 'saving the customer')) return
    setCustomers((cs) => cs.map((x) => (x.id === c.id ? { ...x, ...patch } : x)))
  }

  async function generate() {
    if (!chosen.length) { toastError('Choose a month first'); return }
    if (missingRate.length) { toastError('Every delivery note needs a rate before the statement can be produced'); return }
    const head = letterheads.find((l) => `${l.name} ${l.company}`.toUpperCase().includes('ILEX')) || letterheads[0]
    if (!head) { toastError('No letterhead set up to print on'); return }
    // The logo is deliberately not in the list query — fetch it for this one.
    setBusy(true)
    const { data: full } = await supabase.from('letterheads').select('*').eq('id', head.id).single()
    setBusy(false)
    const ilex = full || head
    const payload = chosen.map((m) => {
      const rows = m.notes.flatMap((n) => {
        const rate = rateFor(n)
        return noteLines(n).map((l) => ({ ...l, rate, commission: (l.net * rate) / 100 }))
      })
      return {
        label: m.label,
        rows,
        net: rows.reduce((a, x) => a + x.net, 0),
        commission: rows.reduce((a, x) => a + x.commission, 0),
      }
    })
    generateCommissionPDF(payload, ilex, GROUP)
    toast(`Statement for ${payload.length} month${payload.length === 1 ? '' : 's'} opened`)
  }

  if (!isAdmin) return <div className="card"><div className="empty">This report is admin-only.</div></div>
  if (notes === null) return <div className="card"><div className="skel skel-title" />{[0, 1, 2].map((i) => <div key={i} className="skel skel-row" />)}</div>

  const grandNet = chosen.reduce((a, m) => a + m.net, 0)
  const grandCom = chosen.reduce((a, m) => a + monthCommission(m), 0)
  const askCount = customers.filter((c) => modeOf(c) === 'ask').length
  const alwaysCount = customers.filter((c) => modeOf(c) === 'always').length

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{GROUP} Commission</h1>
          <div className="sub">
            Orders marked as {GROUP} orders · {groupNotes.length} delivery note{groupNotes.length === 1 ? '' : 's'} on file
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-g" onClick={() => setShowSettings(true)}>⚙ Customer settings</button>
          <button className="btn btn-g" onClick={() => router.push('/')}>← Dashboard</button>
        </div>
      </div>

      {needsMigration ? (
        <p className="hint" style={{ background: '#FBEEEC', border: '1px solid var(--bad, #C24E42)', borderRadius: 8, padding: '10px 12px', color: '#8A2B22', fontWeight: 600 }}>
          ⚠ The database hasn’t been updated for per-order commission yet. Run <span className="mono">026_order_commission.sql</span> in
          Supabase — until then this page can’t tell which orders are {GROUP} orders.
        </p>
      ) : (
        <p className="hint" style={{ marginTop: 0 }}>
          Every Velcourt order goes onto this statement automatically, as do orders for {alwaysCount} customer{alwaysCount === 1 ? '' : 's'} set
          to <b>Every order</b>{askCount > 0 ? <> ({askCount} other customer{askCount === 1 ? ' is' : 's are'} asked on each order)</> : null}.
          If one here isn’t an {GROUP} order, use <b>Not an {GROUP} order</b> on it.
        </p>
      )}

      {loadError && (
        <p className="hint" style={{ background: '#FBEEEC', border: '1px solid var(--bad, #C24E42)', borderRadius: 8, padding: '10px 12px', color: '#8A2B22', fontWeight: 600 }}>
          ⚠ The delivery notes could not be loaded. The database said:<br />
          <span className="mono" style={{ fontWeight: 400 }}>{loadError}</span>
        </p>
      )}

      {(orphaned > 0 || duplicates > 0) && (
        <p className="hint">
          {orphaned > 0 && <>{orphaned} note{orphaned === 1 ? '' : 's'} from deleted orders skipped. </>}
          {duplicates > 0 && <>{duplicates} repeat cop{duplicates === 1 ? 'y' : 'ies'} of a delivery note ignored — each order is counted once, using its most recent copy.</>}
        </p>
      )}

      <MonthPicker months={months} current={current} setCurrent={setCurrent} extra={extra} setExtra={setExtra} fmtMoney={money} />

      {month && (
        <div className="card">
          <div className="ttl">
            <h2>{month.label}</h2>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {month.notes.length} delivery note{month.notes.length === 1 ? '' : 's'} · {money(month.net)}
              {monthUnrated(month) > 0 && <> · <b style={{ color: 'var(--warn, #B07E28)' }}>{monthUnrated(month)} still need a rate</b></>}
            </span>
          </div>

          {month.notes.length === 0 ? <div className="empty">No {GROUP} deliveries in {month.label}.</div> : (
            <>
              {/* One block per delivery note: the rate is agreed per order, so it
                  is set here rather than for the month as a whole. */}
              {month.notes.map((n) => {
                const net = noteNet(n)
                const rate = rateFor(n)
                const lines = noteLines(n)
                return (
                  <div key={n.id} style={{ border: `1px solid ${rate ? 'var(--line)' : 'var(--warn, #B07E28)'}`, borderRadius: 11, padding: '12px 14px', marginBottom: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: 'var(--heading)', fontSize: 14 }}>
                          <Link href={`/orders/${n.order_id}`} style={{ color: 'inherit' }}>{n.doc_no}</Link>
                          {' '}<span className="muted" style={{ fontWeight: 500, fontSize: 12.5 }}>· {prettyDate(n.doc_date)}</span>
                        </div>
                        <div style={{ fontSize: 12.5, marginTop: 2 }}>
                          {customerNameOf(n)}
                          {n.totals?.po_ref ? <span className="muted"> · customer no. {n.totals.po_ref}</span> : null}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>Rate:</span>
                        {RATES.map((r) => (
                          <label key={r} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textTransform: 'none', letterSpacing: 0, fontWeight: 700, fontSize: 13, cursor: 'pointer', margin: 0 }}>
                            <input type="checkbox" checked={rate === r} onChange={() => setRate(n, r)}
                              style={{ width: 'auto', height: 16, accentColor: 'var(--accent)' }} />
                            {r}%
                          </label>
                        ))}
                        <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                          {money(net)}
                          {rate ? <span style={{ color: 'var(--accent)' }}> → {money((net * rate) / 100)}</span>
                                : <span style={{ color: 'var(--warn, #B07E28)', fontFamily: 'var(--font-body)', fontSize: 11.5 }}> · pick a rate</span>}
                        </span>
                      </div>
                    </div>

                    <div className="row c2" style={{ marginTop: 10, marginBottom: 6 }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>Invoice to</label>
                        <div style={{ fontSize: 12 }}>{lines[0]?.invoiceTo || '—'}</div>
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>Delivery address</label>
                        <div style={{ fontSize: 12 }}>{lines[0]?.deliverTo || '—'}</div>
                      </div>
                    </div>

                    <table className="tbl tbl-cards" style={{ minWidth: 0 }}>
                      <thead><tr>
                        <th>Product</th>
                        <th style={{ textAlign: 'right' }}>Volume</th>
                        <th style={{ textAlign: 'right' }}>Qty</th>
                        <th style={{ textAlign: 'right' }}>Net</th>
                        <th style={{ textAlign: 'right' }}>Commission</th>
                      </tr></thead>
                      <tbody>
                        {lines.map((l, i) => (
                          <tr key={i}>
                            <td data-label="Product">{l.product}</td>
                            <td className="mono" style={{ textAlign: 'right' }} data-label="Volume">{l.unitVol ? `${fmt(l.unitVol)} L` : '—'}</td>
                            <td className="mono" style={{ textAlign: 'right' }} data-label="Qty">{l.qty || '—'}</td>
                            <td className="mono" style={{ textAlign: 'right' }} data-label="Net">{money(l.net)}</td>
                            <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }} data-label="Commission">
                              {rate ? money((l.net * rate) / 100) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div style={{ textAlign: 'right', marginTop: 6 }}>
                      <button className="btn btn-g btn-sm" onClick={() => removeFromStatement(n)}>Not an {GROUP} order</button>
                    </div>
                  </div>
                )
              })}

              <div className="stat-row">
                <Stat label={`${month.label} net sales`} value={money(month.net)} sub={`${month.notes.length} delivery note${month.notes.length === 1 ? '' : 's'}`} />
                <Stat label="Rated" value={`${month.notes.length - monthUnrated(month)} of ${month.notes.length}`} sub={monthUnrated(month) > 0 ? 'set a rate on each note' : 'all notes rated'} />
                <Stat label="Commission this month" value={monthUnrated(month) > 0 ? '—' : money(monthCommission(month))} />
              </div>
            </>
          )}
        </div>
      )}

      <div className="card">
        <div className="ttl"><h2>Generate the statement</h2></div>
        <p className="hint" style={{ marginTop: 0 }}>
          {chosen.length === 0 ? 'Choose a month above.' : (
            <>Covering <b>{chosen.map((m) => m.label).join(', ')}</b> — net {money(grandNet)}
              {missingRate.length === 0
                ? <>, commission <b>{money(grandCom)}</b>.</>
                : <>. <b>{missingRate.reduce((a, m) => a + monthUnrated(m), 0)} delivery note(s) still need a rate</b> in {missingRate.map((m) => m.label).join(', ')}.</>}
              {' '}Prints landscape on the Ilex letterhead.</>
          )}
        </p>
        <button className="btn btn-a" disabled={busy || !chosen.length || missingRate.length > 0} onClick={generate}>
          📄 Generate commission statement
        </button>
      </div>

      {showSettings && (
        <div className="modal-bg" onClick={() => !busy && setShowSettings(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560, textAlign: 'left' }}>
            <h2 style={{ marginBottom: 6 }}>{GROUP} — customer settings</h2>
            <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>
              <b>Every order</b> puts all their orders on the statement automatically (Velcourt, and the {GROUP} customer itself).
              <b>Ask on each order</b> brings up “Is this an {GROUP} order?” whenever an order is entered for that customer.
            </p>
            <div style={{ maxHeight: 380, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 9 }}>
              {customers.map((c) => {
                const mode = modeOf(c)
                return (
                  <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
                    <span style={{ flex: 1, minWidth: 160, fontSize: 13, color: mode === 'never' ? 'var(--ink)' : 'var(--accent)', fontWeight: mode === 'never' ? 500 : 700 }}>{c.name}</span>
                    <div className="theme-tog" style={{ background: 'var(--field-bg)' }}>
                      {[['never', 'No'], ['ask', 'Ask on each order'], ['always', 'Every order']].map(([k, label]) => (
                        <button key={k} className={mode === k ? 'on' : ''} disabled={busy} onClick={() => mode !== k && setMode(c, k)}>{label}</button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <button className="btn btn-a" onClick={() => setShowSettings(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, sub }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}
