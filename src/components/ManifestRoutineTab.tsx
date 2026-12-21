import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, FileDown, FileSpreadsheet, RefreshCw, Search } from 'lucide-react'
import {
  getManifestClosures, getOpenManifests,
  type EmailBranch, type ManifestClosure, type OpenManifestRow, type OpenManifestsResponse
} from '../services/api'
import { buildXlsx, downloadBlob, type XlsxCell } from '../utils/xlsx'
import {
  brDate, brDateTime, cleanPlate, CloseManifestModal, errorMessage, FleetGroupSelect, useFleetGroupFilter
} from './manifestShared'

type BranchFilter = 'ALL' | EmailBranch | 'SEM'
const BRANCH_NAMES: Record<string, string> = { RJ: 'Rio de Janeiro', SP: 'São Paulo', RB: 'Ribeirão Preto', SEM: 'Sem filial / terceiros' }
const BRANCH_ORDER = ['RJ', 'SP', 'RB', 'SEM']
const MIN_AGE_OPTIONS = [
  { value: 0, label: 'Todos (inclui hoje)' },
  { value: 1, label: 'Abertos há 1+ dia' },
  { value: 2, label: 'Abertos há 2+ dias' },
  { value: 3, label: 'Abertos há 3+ dias' },
  { value: 5, label: 'Abertos há 5+ dias' }
]

interface Section { code: string; name: string; types: Array<{ vehicleType: string; rows: OpenManifestRow[] }>; count: number }

const age = (m: OpenManifestRow) => m.ageDays ?? 0
const ageText = (m: OpenManifestRow) => age(m) > 0 ? `${age(m)}d` : 'hoje'
const pendingText = (m: OpenManifestRow) => m.closable ? 'Fechar no ESL (sem canhoto? pode dar baixa no painel)' : 'Fechar no ESL'
const todayIso = () => new Date().toLocaleDateString('sv-SE')
const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function groupSections(rows: OpenManifestRow[]): Section[] {
  const byBranch = new Map<string, Map<string, OpenManifestRow[]>>()
  for (const m of rows) {
    const b = m.branch || 'SEM'
    if (!byBranch.has(b)) byBranch.set(b, new Map())
    const types = byBranch.get(b)!
    const t = m.vehicleType || 'Sem tipo'
    if (!types.has(t)) types.set(t, [])
    types.get(t)!.push(m)
  }
  return [...byBranch.entries()]
    .sort(([a], [b]) => (BRANCH_ORDER.indexOf(a) + 99) % 99 - (BRANCH_ORDER.indexOf(b) + 99) % 99 || a.localeCompare(b))
    .map(([code, types]) => ({
      code,
      name: BRANCH_NAMES[code] || code,
      count: [...types.values()].reduce((s, l) => s + l.length, 0),
      types: [...types.entries()]
        .sort(([a, la], [b, lb]) => lb.length - la.length || a.localeCompare(b, 'pt-BR'))
        .map(([vehicleType, list]) => ({ vehicleType, rows: [...list].sort((x, y) => age(y) - age(x) || x.numero.localeCompare(y.numero)) }))
    }))
}

export default function ManifestRoutineTab({ defaultDays, onError, onNotice }: {
  defaultDays: number; onError: (m: string) => void; onNotice: (m: string) => void
}) {
  const [branch, setBranch] = useState<BranchFilter>('ALL')
  const [days, setDays] = useState(Math.max(defaultDays, 7))
  const [minAge, setMinAge] = useState(1)
  const [onlyDeliveries, setOnlyDeliveries] = useState(false)
  const [query, setQuery] = useState('')
  const [data, setData] = useState<OpenManifestsResponse | null>(null)
  const [closures, setClosures] = useState<ManifestClosure[]>([])
  const [loading, setLoading] = useState(false)
  const [confirm, setConfirm] = useState<OpenManifestRow | null>(null)
  const fleet = useFleetGroupFilter('routine.fleetGroup', onError)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [report, list] = await Promise.all([
        getOpenManifests(branch === 'ALL' || branch === 'SEM' ? [] : [branch], days, fleet.groupId),
        getManifestClosures()
      ])
      setData(report); setClosures(list)
    } catch (e) { onError(errorMessage(e, 'Não foi possível carregar os manifestos abertos.')) }
    finally { setLoading(false) }
  }, [branch, days, onError, fleet.groupId])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('pt-BR')
    return (data?.manifests || []).filter(m =>
      (!fleet.plates || fleet.plates.has(cleanPlate(m.plate))) &&
      (branch !== 'SEM' || m.branch === 'SEM') &&
      age(m) >= minAge &&
      (!onlyDeliveries || m.closable) &&
      (!q || `${m.numero} ${m.plate} ${m.driver} ${m.destination} ${m.trailers.join(' ')}`.toLocaleLowerCase('pt-BR').includes(q))
    )
  }, [data, fleet.plates, branch, minAge, onlyDeliveries, query])
  const sections = useMemo(() => groupSections(rows), [rows])

  // Distribuições com baixa só no painel: continuam abertas no ESL, entram no relatório.
  const panelOnly = useMemo(() => closures.filter(c =>
    (!data?.fromDate || (c.closed_at || '') >= data.fromDate.slice(0, 10)) &&
    (!fleet.plates || fleet.plates.has(cleanPlate(c.plate))) &&
    (!query.trim() || `${c.manifest_number} ${c.plate} ${c.note}`.toLowerCase().includes(query.trim().toLowerCase()))
  ), [closures, fleet.plates, query])

  const kpis = useMemo(() => ({
    pending: rows.length,
    closable: rows.filter(m => m.closable).length,
    oldest: rows.reduce((max, m) => Math.max(max, age(m)), 0),
    closedToday: closures.filter(c => (c.closed_at || '').slice(0, 10) === todayIso() || new Date(c.closed_at).toLocaleDateString('sv-SE') === todayIso()).length
  }), [rows, closures])

  const filterLabel = [
    branch === 'ALL' ? 'Todas as filiais' : branch === 'SEM' ? 'Sem filial' : `${branch} · ${BRANCH_NAMES[branch]}`,
    fleet.groupName || 'Toda a frota',
    MIN_AGE_OPTIONS.find(o => o.value === minAge)?.label || '',
    onlyDeliveries ? 'Só distribuição/lotação' : '',
    data ? `Manifestos desde ${brDate(data.fromDate)}` : ''
  ].filter(Boolean).join(' · ')
  const stamp = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
  const fileBase = `pendencias-esl-${todayIso()}${fleet.groupName ? `-${fleet.groupName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : ''}`

  function exportExcel() {
    const header = ['Filial', 'Tipo de veículo', 'Manifesto', 'Data', 'Dias aberto', 'Placa', 'Carretas', 'Serviço', 'Status ESL', 'Motorista', 'Destino', 'Entregas', 'Pendência', 'Fechado no ESL?', 'Observação']
    const list: XlsxCell[][] = []
    for (const s of sections) for (const t of s.types) for (const m of t.rows) list.push([
      s.code === 'SEM' ? 'Sem filial' : s.code, t.vehicleType, m.numero, brDate(m.date), age(m), m.plate, m.trailers.join(' + '),
      m.service, m.status, m.driver, m.destination, m.deliveries, pendingText(m), '', ''
    ])
    const summary: XlsxCell[][] = []
    for (const s of sections) for (const t of s.types) summary.push([
      s.code === 'SEM' ? 'Sem filial' : s.code, t.vehicleType, t.rows.length,
      t.rows.filter(m => age(m) === 1).length, t.rows.filter(m => age(m) >= 2 && age(m) <= 3).length, t.rows.filter(m => age(m) > 3).length,
      t.rows.filter(m => m.closable).length
    ])
    const blob = buildXlsx([
      { name: 'Pendências ESL', columns: header.map((h, i) => ({ header: h, width: [8, 22, 12, 11, 11, 10, 16, 20, 14, 26, 44, 9, 30, 15, 30][i] })), rows: list },
      { name: 'Resumo', columns: ['Filial', 'Tipo de veículo', 'Pendentes', '1 dia', '2–3 dias', '4+ dias', 'Distrib./Lot.'].map((h, i) => ({ header: h, width: i === 1 ? 24 : 12 })), rows: summary },
      { name: 'Baixa só no painel', columns: ['Manifesto', 'Placa', 'Status ESL', 'Motivo / observação', 'Baixa por', 'Baixa em', 'Fechado no ESL?'].map((h, i) => ({ header: h, width: [12, 10, 16, 40, 30, 18, 15][i] })),
        rows: panelOnly.map(c => [c.manifest_number || String(c.manifest_id), c.plate, c.manifest_status, c.note, c.closed_by_email, brDateTime(c.closed_at), '']) }
    ])
    downloadBlob(blob, `${fileBase}.xlsx`)
  }

  function exportPdf() {
    const win = window.open('', '_blank')
    if (!win) { onError('O navegador bloqueou a janela do PDF. Libere pop-ups para este site e tente de novo.'); return }
    const box = '<span class="box"></span>'
    const tables = sections.map(s => `
      <h2>${esc(s.code === 'SEM' ? 'Sem filial' : `${s.code} · ${s.name}`)} <small>${s.count} pendente(s)</small></h2>
      ${s.types.map(t => `
        <table><colgroup><col style="width:4%"><col style="width:7%"><col style="width:7%"><col style="width:4%"><col style="width:9%"><col style="width:11%"><col style="width:8%"><col style="width:13%"><col style="width:19%"><col style="width:18%"></colgroup>
          <thead><tr><th class="ck">ESL</th><th>Manifesto</th><th>Data</th><th>Dias</th><th>Placa</th><th>Serviço</th><th>Status</th><th>Motorista</th><th>Destino</th><th class="obs">O que ficou pendente</th></tr></thead>
          <tbody>
            <tr class="type"><td colspan="10">${esc(t.vehicleType)} · ${t.rows.length}</td></tr>
            ${t.rows.map(m => `<tr class="${age(m) > 3 ? 'late' : ''}">
              <td class="ck">${box}</td><td><b>${esc(m.numero)}</b></td><td>${esc(brDate(m.date))}</td><td class="c">${esc(ageText(m))}</td>
              <td><b>${esc(m.plate)}</b>${m.trailers.length ? `<br><small>${esc(m.trailers.join(' + '))}</small>` : ''}</td>
              <td>${esc(m.service)}${m.deliveries ? `<br><small>${m.deliveries} entrega(s)</small>` : ''}</td>
              <td>${esc(m.status)}</td><td>${esc(m.driver || '—')}</td><td>${esc(m.destination || '—')}</td><td class="obs"></td>
            </tr>`).join('')}
          </tbody>
        </table>`).join('')}`).join('')
    const panelTable = panelOnly.length ? `
      <h2>Distribuições com baixa só no painel <small>continuam abertas no ESL</small></h2>
      <table><colgroup><col style="width:4%"><col style="width:8%"><col style="width:9%"><col style="width:10%"><col style="width:30%"><col style="width:14%"><col style="width:25%"></colgroup>
        <thead><tr><th class="ck">ESL</th><th>Manifesto</th><th>Placa</th><th>Status</th><th>Motivo / observação</th><th>Baixa em</th><th class="obs">O que ficou pendente</th></tr></thead>
        <tbody>${panelOnly.map(c => `<tr><td class="ck">${box}</td><td><b>${esc(c.manifest_number || c.manifest_id)}</b></td><td>${esc(c.plate || '—')}</td><td>${esc(c.manifest_status || '')}</td><td>${esc(c.note || '')}</td><td>${esc(brDateTime(c.closed_at))}</td><td class="obs"></td></tr>`).join('')}</tbody>
      </table>` : ''
    win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(fileBase)}</title><style>
      @page{size:A4 landscape;margin:10mm}
      *{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;font-size:10px}
      header{display:flex;align-items:center;gap:14px;border-bottom:2px solid #0f2747;padding-bottom:8px;margin-bottom:8px}
      header img{width:90px}header h1{font-size:17px;margin:0 0 3px}header p{margin:0;color:#444}
      .kpis{display:flex;gap:18px;margin:6px 0 10px;font-size:11px}.kpis b{font-size:14px}
      h2{font-size:13px;margin:12px 0 4px;color:#0f2747}h2 small{font-weight:normal;color:#666;font-size:10px}
      table{width:100%;table-layout:fixed;border-collapse:collapse;margin-bottom:6px;page-break-inside:auto}tr{page-break-inside:avoid}
      th{background:#0f2747;color:#fff;text-align:left;padding:4px;font-size:9px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      td{border-bottom:1px solid #ddd;padding:4px;vertical-align:top}td small{color:#555}
      tr.type td{background:#e8ecf2;font-weight:bold;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      tr.late td{background:#fdf1e4;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .ck{text-align:center}.c{text-align:center}td{word-wrap:break-word}
      .box{display:inline-block;width:12px;height:12px;border:1.5px solid #333;border-radius:2px}
      footer{margin-top:16px;display:flex;gap:40px;font-size:11px}footer span{flex:1;border-top:1px solid #333;padding-top:3px}
    </style></head><body>
      <header><img src="${location.origin}/transmassa-logo.png" alt=""><div>
        <h1>Pendências para fechar no ESL</h1><p>${esc(filterLabel)} · gerado em ${esc(stamp)}</p></div></header>
      <div class="kpis"><span>Pendentes: <b>${kpis.pending}</b></span><span>Distribuição/lotação: <b>${kpis.closable}</b></span><span>Mais antigo: <b>${kpis.oldest}d</b></span><span>Baixa só no painel: <b>${panelOnly.length}</b></span></div>
      ${tables || '<p>Nenhum manifesto pendente com esses filtros.</p>'}
      ${panelTable}
      <footer><span>Responsável pelo fechamento</span><span>Data / hora</span><span>Conferido por</span></footer>
      <script>window.onload=function(){setTimeout(function(){window.print()},300)}</script>
    </body></html>`)
    win.document.close()
  }

  return (
    <>
      <div className="routine-intro">
        <strong>Rotina de fechamento</strong>
        <p>Lista o que está aberto no ESL para fechar. Exporte em PDF ou Excel, entregue para quem fecha no ESL e anote o que ficou pendente.
          A baixa no painel é só para distribuição/lotação sem canhoto: ela tira o manifesto do painel operacional, mas ele continua neste relatório até ser fechado no ESL.</p>
      </div>

      <div className="queue-tools">
        <div className="queue-branch-switch email-switch">
          {(['ALL', 'RJ', 'SP', 'RB', 'SEM'] as const).map(code => (
            <button key={code} className={branch === code ? 'active' : ''} onClick={() => setBranch(code)}>
              {code === 'ALL' ? 'Todas' : code === 'SEM' ? 'Sem filial' : code}
            </button>
          ))}
        </div>
        <FleetGroupSelect groups={fleet.groups} value={fleet.groupId} onChange={fleet.setGroupId}/>
        <label className="email-inline">Idade
          <select value={minAge} onChange={e => setMinAge(Number(e.target.value))}>
            {MIN_AGE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="email-inline">Período
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            {[3, 4, 5, 7, 10, 15, 30].map(d => <option key={d} value={d}>Últimos {d} dias</option>)}
          </select>
        </label>
        <label className="email-check"><input type="checkbox" checked={onlyDeliveries} onChange={e => setOnlyDeliveries(e.target.checked)}/> Só distribuição</label>
        <label className="queue-search"><Search/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Manifesto, placa, motorista ou destino"/></label>
      </div>

      <div className="routine-actions">
        <button className="queue-print" onClick={exportPdf} disabled={!data}><FileDown/> Gerar PDF</button>
        <button className="queue-print" onClick={exportExcel} disabled={!data}><FileSpreadsheet/> Baixar Excel</button>
        <button className="queue-print" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'spin' : ''}/> Atualizar</button>
      </div>

      {data && (
        <div className="email-kpis">
          <div className="warn"><span>Pendentes no ESL</span><strong>{kpis.pending}</strong><small>{fleet.groupName || 'Toda a frota'}</small></div>
          <div className="info"><span>Distribuição/Lotação</span><strong>{kpis.closable}</strong><small>podem ter baixa no painel</small></div>
          <div><span>Mais antigo</span><strong>{kpis.oldest}d</strong><small>em aberto</small></div>
          <div className="ok"><span>Baixa só no painel</span><strong>{panelOnly.length}</strong><small>{kpis.closedToday} hoje · ainda abertas no ESL</small></div>
        </div>
      )}

      {loading && !data && <div className="queue-empty">Carregando manifestos...</div>}
      {data && !sections.length && <div className="queue-empty">Nenhum manifesto pendente com esses filtros.</div>}

      {sections.map(s => (
        <section key={s.code} className="routine-branch">
          <h3>{s.code === 'SEM' ? 'Sem filial' : `${s.code} · ${s.name}`} <small>{s.count} pendente(s)</small></h3>
          {s.types.map(t => (
            <div key={t.vehicleType} className="queue-board email-table routine-table">
              <div className="routine-type">{t.vehicleType} <small>{t.rows.length}</small></div>
              <div className="email-row head">
                <span>Filial</span><span>Manifesto</span><span>Data</span><span>Placa</span><span>Grupo</span><span>Serviço</span><span>Status</span><span>Motorista</span><span>Destino</span><span/>
              </div>
              {t.rows.map(m => (
                <div key={m.id} className={`email-row ${age(m) > 0 ? 'older' : ''}`}>
                  <span>{m.branch === 'SEM' ? '—' : m.branch}</span>
                  <span><b>{m.numero}</b></span>
                  <span>{brDate(m.date)}<small className={age(m) > 0 ? 'age warn' : 'age ok'}>{age(m) > 0 ? `${age(m)}d aberto` : 'hoje'}</small></span>
                  <span><b>{m.plate}</b>{m.trailers.length > 0 && <small>{m.trailers.join(' + ')}</small>}</span>
                  <span>{m.vehicleType}{m.ownership === 'THIRD_PARTY' && <small>terceiro</small>}</span>
                  <span>{m.service}{m.deliveries > 0 && <small>{m.deliveries} entrega(s)</small>}</span>
                  <span>{m.status}</span>
                  <span>{m.driver || '—'}</span>
                  <span className="dest">{m.destination || '—'}</span>
                  <span>{m.closable
                    ? <button className="email-close-btn" title="Distribuição sem canhoto: tira do painel operacional, continua pendente no ESL" onClick={() => setConfirm(m)}><CheckCircle2/> Baixa no painel</button>
                    : <small className="muted">fechar no ESL</small>}</span>
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}

      {panelOnly.length > 0 && (
        <section className="email-closures">
          <div className="history-title"><div><span>AINDA ABERTAS NO ESL</span><h2>Distribuições com baixa só no painel</h2></div><p>Saíram do painel operacional (sem canhoto), mas precisam ser fechadas no ESL. Entram no PDF e no Excel.</p></div>
          {panelOnly.slice(0, 50).map(c => (
            <div className="email-closure" key={c.manifest_id}>
              <b>Manifesto {c.manifest_number || c.manifest_id}</b>
              <span>{c.plate || '—'}</span>
              <span>{c.manifest_status || ''}</span>
              <span>{c.note || ''}</span>
              <span>{c.closed_by_email || ''} · {brDateTime(c.closed_at)}</span>
              <span/>
            </div>
          ))}
        </section>
      )}

      {confirm && (
        <CloseManifestModal
          manifest={confirm}
          onCancel={() => setConfirm(null)}
          onError={onError}
          onDone={async m => {
            onNotice(`Baixa no painel registrada no manifesto ${m.numero} (${m.plate}). Ele continua no relatório até ser fechado no ESL.`)
            setConfirm(null)
            await load()
          }}
        />
      )}
    </>
  )
}
