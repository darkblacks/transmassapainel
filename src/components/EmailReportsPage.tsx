import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, CheckCircle2, ClipboardCheck, Clock3, Eye, History, Mail, PackageCheck, Plus, RefreshCw,
  Search, Send, ShieldAlert, Trash2, Undo2, Users, X
} from 'lucide-react'
import {
  checkEmailSmtp, createEmailRecipient, deleteEmailRecipient, getEmailPreview,
  getEmailReports, getManifestClosures, getOpenManifests, reopenManifest, saveEmailSettings,
  sendEmailTest, updateEmailRecipient,
  type EmailBranch, type EmailRecipient, type EmailReportsStatus, type ManifestClosure,
  type OpenManifestRow, type OpenManifestsResponse, type BranchServiceSummary, type ServiceGroupRow
} from '../services/api'
import ManifestRoutineTab from './ManifestRoutineTab'
import {
  brDate, brDateTime, cleanPlate, CloseManifestModal, errorMessage, FleetGroupSelect, useFleetGroupFilter
} from './manifestShared'

type Tab = 'manifests' | 'routine' | 'config' | 'preview' | 'history'
const BRANCH_OPTIONS: Array<{ code: EmailBranch; name: string }> = [
  { code: 'RJ', name: 'Rio de Janeiro' },
  { code: 'SP', name: 'São Paulo' },
  { code: 'RB', name: 'Ribeirão Preto' }
]
const EMPTY_RECIPIENT = { name: '', to: '', cc: '', branches: [] as EmailBranch[], enabled: true, fleetGroupId: null as number | null }
type RecipientForm = typeof EMPTY_RECIPIENT

/** Grupo padrão para listas novas: o escolhido na aba Manifestos, senão o grupo do Alexandre. */
function defaultGroupId(status: EmailReportsStatus): number | null {
  const groups = status.fleetGroups || []
  const fromFilter = Number(localStorage.getItem('manifests.fleetGroup'))
  if (groups.some(g => g.id === fromFilter)) return fromFilter
  return groups.find(g => g.isDefault)?.id ?? null
}
/** Filial escolhida na aba Manifestos (Todas/Sem filial = nenhuma marcada). */
function defaultBranches(): EmailBranch[] {
  const b = localStorage.getItem('manifests.branch')
  return b === 'RJ' || b === 'SP' || b === 'RB' ? [b] : []
}
const groupLabel = (status: EmailReportsStatus, id?: number | null) =>
  id == null ? 'Toda a frota (todas as placas)' : status.fleetGroups?.find(g => g.id === id)?.name || `Grupo ${id}`

const branchLabel = (codes: string[]) => codes.length ? codes.join(', ') : 'Todas as filiais'
type ServiceKey = 'available' | 'collection' | 'distribution' | 'transfer' | 'maintenance'
function serviceKey(service: string): ServiceKey {
  const s = service.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (s.includes('manut')) return 'maintenance'
  if (s.includes('distrib') || s.includes('lota') || s.includes('entrega')) return 'distribution'
  if (s.includes('transf')) return 'transfer'
  if (s.includes('colet')) return 'collection'
  return 'available'
}
/** Recalcula o resumo por filial mantendo só as placas do grupo de frota escolhido. */
function filterSummary(summary: BranchServiceSummary[], plates: Set<string>): BranchServiceSummary[] {
  return summary.map(b => {
    const groups: ServiceGroupRow[] = b.groups.map(g => {
      const kept = g.plates.filter(p => plates.has(cleanPlate(p.plate)))
      const row: ServiceGroupRow = { vehicleType: g.vehicleType, total: kept.length, available: 0, collection: 0, distribution: 0, transfer: 0, maintenance: 0, plates: kept }
      kept.forEach(p => { row[serviceKey(p.service)] += 1 })
      return row
    }).filter(g => g.total > 0)
    const totals = groups.reduce((t, g) => ({
      total: t.total + g.total, available: t.available + g.available, collection: t.collection + g.collection,
      distribution: t.distribution + g.distribution, transfer: t.transfer + g.transfer, maintenance: t.maintenance + g.maintenance
    }), { total: 0, available: 0, collection: 0, distribution: 0, transfer: 0, maintenance: 0 })
    return { ...b, groups, totals }
  })
}
const statusText: Record<string, string> = {
  sent: 'Enviado', sending: 'Enviando', retry: 'Nova tentativa', failed: 'Falhou', uncertain: 'Incerto (conferir)'
}

export default function EmailReportsPage({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('manifests')
  const [status, setStatus] = useState<EmailReportsStatus | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const loadStatus = useCallback(async () => {
    try { setStatus(await getEmailReports()); setError('') } catch (e) { setError(errorMessage(e, 'Não foi possível carregar a configuração de e-mails.')) }
  }, [])
  useEffect(() => { void loadStatus() }, [loadStatus])

  async function run<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await fn()
      if (ok) setNotice(ok)
      return result
    } catch (e) {
      setError(errorMessage(e, 'Operação não concluída.'))
      return undefined
    } finally { setBusy(false) }
  }

  return (
    <div className="history-page email-page">
      <header className="coupling-hero">
        <div className="brand-area">
          <img src="/transmassa-logo.png" alt="Transmassa"/>
          <div>
            <span>TRANSMASSA · TORRE DE CONTROLE</span>
            <h1>Manifestos e e-mails</h1>
            <p>Manifestos abertos para fechar, baixa de distribuição e e-mails automáticos das {status?.settings.times.join(' e ') || '08:30 e 12:00'}.</p>
          </div>
        </div>
        <div className="queue-actions">
          <button onClick={onBack}><ArrowLeft/> Voltar</button>
          <button onClick={() => void loadStatus()}><RefreshCw/> Atualizar</button>
        </div>
      </header>

      <main className="history-content">
        <div className="email-tabs">
          <button className={tab === 'manifests' ? 'active' : ''} onClick={() => setTab('manifests')}><PackageCheck/> Manifestos abertos</button>
          <button className={tab === 'routine' ? 'active' : ''} onClick={() => setTab('routine')}><ClipboardCheck/> Rotina de fechamento</button>
          <button className={tab === 'config' ? 'active' : ''} onClick={() => setTab('config')}><Users/> Destinatários e horários</button>
          <button className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')}><Eye/> Prévia e teste</button>
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><History/> Histórico de envios</button>
          {status && (
            <span className={`email-pill ${status.settings.enabled ? 'on' : 'off'}`}>
              <Mail/> Envio automático {status.settings.enabled ? `ligado · ${status.settings.times.join(' · ')}` : 'desligado'}
            </span>
          )}
        </div>

        {error && <div className="queue-alert"><ShieldAlert/><div><strong>Atenção</strong><p>{error}</p></div></div>}
        {notice && <div className="email-notice"><CheckCircle2/>{notice}</div>}

        {tab === 'manifests' && <ManifestsTab defaultDays={status?.settings.windowDays ?? 4} onError={setError} onNotice={setNotice}/>}
        {tab === 'routine' && <ManifestRoutineTab defaultDays={status?.settings.windowDays ?? 4} onError={setError} onNotice={setNotice}/>}
        {tab === 'config' && status && <ConfigTab status={status} busy={busy} run={run} setStatus={setStatus}/>}
        {tab === 'preview' && status && <PreviewTab status={status} busy={busy} run={run} reload={loadStatus}/>}
        {tab === 'history' && status && <HistoryTab status={status}/>}
      </main>
    </div>
  )
}

// ---------------------------------------------------------------- Manifestos
function ManifestsTab({ defaultDays, onError, onNotice }: { defaultDays: number; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const [branch, setBranch] = useState<'ALL' | EmailBranch | 'SEM'>(() => (localStorage.getItem('manifests.branch') as 'ALL' | EmailBranch | 'SEM') || 'ALL')
  useEffect(() => { localStorage.setItem('manifests.branch', branch) }, [branch])
  const [days, setDays] = useState(defaultDays)
  const [onlyDeliveries, setOnlyDeliveries] = useState(false)
  const [onlyOlder, setOnlyOlder] = useState(false)
  const [query, setQuery] = useState('')
  const [data, setData] = useState<OpenManifestsResponse | null>(null)
  const [closures, setClosures] = useState<ManifestClosure[]>([])
  const [loading, setLoading] = useState(false)
  const [confirm, setConfirm] = useState<OpenManifestRow | null>(null)
  const fleet = useFleetGroupFilter('manifests.fleetGroup', onError)
  const groupPlates = fleet.plates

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
      (!groupPlates || groupPlates.has(cleanPlate(m.plate))) &&
      (branch !== 'SEM' || m.branch === 'SEM') &&
      (!onlyDeliveries || m.closable) &&
      (!onlyOlder || (m.ageDays ?? 0) > 0) &&
      (!q || `${m.numero} ${m.plate} ${m.driver} ${m.destination} ${m.trailers.join(' ')}`.toLocaleLowerCase('pt-BR').includes(q))
    )
  }, [data, branch, onlyDeliveries, onlyOlder, query, groupPlates])

  const groupName = fleet.groupName
  const summary = useMemo(() => data ? (groupPlates ? filterSummary(data.summary, groupPlates) : data.summary) : [], [data, groupPlates])
  const totals = useMemo(() => {
    if (!data || !groupPlates) return data?.totals
    const list = data.manifests.filter(m => groupPlates.has(cleanPlate(m.plate)))
    return {
      open: list.length,
      today: list.filter(m => (m.ageDays ?? 0) <= 0).length,
      older: list.filter(m => (m.ageDays ?? 0) > 0).length,
      deliveries: list.filter(m => m.closable).length
    }
  }, [data, groupPlates])

  async function undo(c: ManifestClosure) {
    if (!window.confirm(`Desfazer a baixa do manifesto ${c.manifest_number || c.manifest_id}?`)) return
    try { await reopenManifest(c.manifest_id); onNotice(`Baixa desfeita: manifesto ${c.manifest_number || c.manifest_id} voltou para o painel.`); await load() }
    catch (e) { onError(errorMessage(e, 'Não foi possível desfazer a baixa.')) }
  }

  return (
    <>
      <div className="queue-tools">
        <div className="queue-branch-switch email-switch">
          {(['ALL', 'RJ', 'SP', 'RB', 'SEM'] as const).map(code => (
            <button key={code} className={branch === code ? 'active' : ''} onClick={() => setBranch(code)}>
              {code === 'ALL' ? 'Todas' : code === 'SEM' ? 'Sem filial' : code}
            </button>
          ))}
        </div>
        <FleetGroupSelect groups={fleet.groups} value={fleet.groupId} onChange={fleet.setGroupId}/>
        <label className="email-inline">Período
          <select value={days} onChange={e => setDays(Number(e.target.value))}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 10, 15].map(d => <option key={d} value={d}>{d === 0 ? 'Só hoje' : `Últimos ${d} dias + hoje`}</option>)}
          </select>
        </label>
        <label className="email-check"><input type="checkbox" checked={onlyDeliveries} onChange={e => setOnlyDeliveries(e.target.checked)}/> Só distribuição</label>
        <label className="email-check"><input type="checkbox" checked={onlyOlder} onChange={e => setOnlyOlder(e.target.checked)}/> Só dias anteriores</label>
        <label className="queue-search"><Search/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Manifesto, placa, motorista ou destino"/></label>
        <button className="queue-print" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'spin' : ''}/> Atualizar</button>
      </div>

      {data && totals && (
        <div className="email-kpis">
          <div><span>Abertos</span><strong>{totals.open}</strong><small>desde {brDate(data.fromDate)}{groupName ? ` · ${groupName}` : ''}</small></div>
          <div className="ok"><span>De hoje</span><strong>{totals.today}</strong></div>
          <div className="warn"><span>Dias anteriores (fechar)</span><strong>{totals.older}</strong></div>
          <div className="info"><span>Distribuição/Lotação (podem ter baixa)</span><strong>{totals.deliveries}</strong></div>
        </div>
      )}

      {data && branch !== 'SEM' && (
        <section className="email-groups">
          {summary.map(b => (
            <article key={b.code} className="email-group-card">
              <header><strong>{b.code} · {b.name}</strong><span>{b.totals.total} veículos próprios{groupName ? ` · ${groupName}` : ''}</span></header>
              <table>
                <thead><tr><th>Grupo</th><th>Total</th><th>Disp.</th><th>Coleta</th><th>Distrib./Lot.</th><th>Transf.</th><th>Manut.</th></tr></thead>
                <tbody>
                  {b.groups.length === 0 && <tr><td colSpan={7} className="zero">Nenhuma placa deste grupo nesta filial.</td></tr>}
                  {b.groups.map(g => (
                    <tr key={g.vehicleType} title={g.plates.map(p => `${p.plate}: ${p.service}`).join('\n')}>
                      <td>{g.vehicleType}</td><td><b>{g.total}</b></td>
                      <td className={g.available ? 'c-av' : 'zero'}>{g.available}</td>
                      <td className={g.collection ? 'c-col' : 'zero'}>{g.collection}</td>
                      <td className={g.distribution ? 'c-dis' : 'zero'}>{g.distribution}</td>
                      <td className={g.transfer ? 'c-tr' : 'zero'}>{g.transfer}</td>
                      <td className={g.maintenance ? 'c-mt' : 'zero'}>{g.maintenance}</td>
                    </tr>
                  ))}
                  <tr className="total"><td>Total</td><td>{b.totals.total}</td><td>{b.totals.available}</td><td>{b.totals.collection}</td><td>{b.totals.distribution}</td><td>{b.totals.transfer}</td><td>{b.totals.maintenance}</td></tr>
                </tbody>
              </table>
            </article>
          ))}
        </section>
      )}

      <div className="queue-board email-table">
        <div className="email-row head">
          <span>Filial</span><span>Manifesto</span><span>Data</span><span>Placa</span><span>Grupo</span><span>Serviço</span><span>Status</span><span>Motorista</span><span>Destino</span><span/>
        </div>
        {loading && !data && <div className="queue-empty">Carregando manifestos...</div>}
        {data && !rows.length && <div className="queue-empty">Nenhum manifesto aberto com esses filtros.</div>}
        {rows.map(m => (
          <div key={m.id} className={`email-row ${(m.ageDays ?? 0) > 0 ? 'older' : ''}`}>
            <span>{m.branch === 'SEM' ? '—' : m.branch}</span>
            <span><b>{m.numero}</b></span>
            <span>{brDate(m.date)}<small className={(m.ageDays ?? 0) > 0 ? 'age warn' : 'age ok'}>{(m.ageDays ?? 0) > 0 ? `${m.ageDays}d aberto` : 'hoje'}</small></span>
            <span><b>{m.plate}</b>{m.trailers.length > 0 && <small>{m.trailers.join(' + ')}</small>}</span>
            <span>{m.vehicleType}{m.ownership === 'THIRD_PARTY' && <small>terceiro</small>}</span>
            <span>{m.service}{m.deliveries > 0 && <small>{m.deliveries} entrega(s)</small>}</span>
            <span>{m.status}</span>
            <span>{m.driver || '—'}</span>
            <span className="dest">{m.destination || '—'}</span>
            <span>{m.closable
              ? <button className="email-close-btn" onClick={() => setConfirm(m)}><CheckCircle2/> Dar baixa</button>
              : <small className="muted">—</small>}</span>
          </div>
        ))}
      </div>

      <section className="email-closures">
        <div className="history-title"><div><span>BAIXAS NO PAINEL</span><h2>Baixas recentes</h2></div><p>A baixa tira o manifesto do painel e dos e-mails. O ESL não é alterado.</p></div>
        {!closures.length && <div className="queue-empty">Nenhuma baixa registrada.</div>}
        {closures.slice(0, 30).map(c => (
          <div className="email-closure" key={c.manifest_id}>
            <b>Manifesto {c.manifest_number || c.manifest_id}</b>
            <span>{c.plate || '—'}</span>
            <span>{c.manifest_status || ''}</span>
            <span>{c.note || ''}</span>
            <span>{c.closed_by_email || ''} · {brDateTime(c.closed_at)}</span>
            <button onClick={() => void undo(c)}><Undo2/> Desfazer</button>
          </div>
        ))}
      </section>

      {confirm && (
        <CloseManifestModal
          manifest={confirm}
          onCancel={() => setConfirm(null)}
          onError={onError}
          onDone={async m => {
            onNotice(`Baixa registrada no manifesto ${m.numero} (${m.plate}). Ele sai do painel e dos próximos e-mails.`)
            setConfirm(null)
            await load()
          }}
        />
      )}
    </>
  )
}

// ---------------------------------------------------------- Configuração
type Runner = <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>

function ConfigTab({ status, busy, run, setStatus }: { status: EmailReportsStatus; busy: boolean; run: Runner; setStatus: (s: EmailReportsStatus) => void }) {
  const [times, setTimes] = useState<string[]>(status.settings.times)
  const [windowDays, setWindowDays] = useState(status.settings.windowDays)
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [form, setForm] = useState<RecipientForm>(EMPTY_RECIPIENT)
  const groupSupport = Array.isArray(status.fleetGroups)
  const lastSend = status.history.find(h => h.to_list?.length)

  useEffect(() => { setTimes(status.settings.times); setWindowDays(status.settings.windowDays) }, [status.settings])

  async function saveSettings(enabled = status.settings.enabled) {
    const next = await run(() => saveEmailSettings({ enabled, times: times.filter(Boolean), windowDays }),
      enabled ? `Envio automático ligado: ${times.filter(Boolean).join(' e ')}.` : 'Configuração salva. Envio automático desligado.')
    if (next) setStatus(next)
  }
  function edit(r?: EmailRecipient) {
    setEditing(r ? r.id : 'new')
    setForm(r
      ? { name: r.name, to: r.to, cc: r.cc.join(', '), branches: r.branches, enabled: r.enabled, fleetGroupId: r.fleetGroupId ?? null }
      : { ...EMPTY_RECIPIENT, branches: defaultBranches(), fleetGroupId: defaultGroupId(status) })
  }
  /** Lista nova já preenchida com os e-mails do último envio e os filtros da aba Manifestos. */
  function fromLastSend() {
    if (!lastSend) return
    const [first, ...rest] = lastSend.to_list
    const gid = defaultGroupId(status)
    setEditing('new')
    setForm({ ...EMPTY_RECIPIENT, name: gid != null ? `Manifestos · ${groupLabel(status, gid)}` : 'Manifestos abertos', to: first, cc: rest.join(', '), branches: defaultBranches(), fleetGroupId: gid })
  }
  async function saveRecipient() {
    const payload = {
      name: form.name.trim(), to: form.to.trim(),
      cc: form.cc.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean),
      branches: form.branches, enabled: form.enabled,
      ...(groupSupport ? { fleetGroupId: form.fleetGroupId } : {})
    }
    const next = await run(() => editing === 'new' ? createEmailRecipient(payload) : updateEmailRecipient(Number(editing), payload), 'Lista de destinatários salva.')
    if (next) { setStatus(next); setEditing(null) }
  }
  async function toggleRecipient(r: EmailRecipient) {
    const next = await run(() => updateEmailRecipient(r.id, { enabled: !r.enabled }), r.enabled ? `"${r.name}" pausada.` : `"${r.name}" ativada.`)
    if (next) setStatus(next)
  }
  /** Manda agora o mesmo conteúdo da lista para os e-mails dela (usa o envio de teste: assunto com [TESTE]). */
  async function sendNow(r: EmailRecipient) {
    const to = [r.to, ...r.cc]
    if (!window.confirm(`Enviar agora o e-mail da lista "${r.name}" para:\n\n${to.join('\n')}\n\nO assunto vai com [TESTE] e não conta como envio do horário.`)) return
    const result = await run(() => sendEmailTest({ to, recipientId: r.id }))
    if (result) {
      const next = await run(getEmailReports, `E-mail da lista "${r.name}" enviado para ${result.to.join(', ')} com ${result.manifests} manifestos. Confira a caixa de entrada (e o spam).`)
      if (next) setStatus(next)
    }
  }
  async function remove(r: EmailRecipient) {
    if (!window.confirm(`Excluir a lista "${r.name}"?`)) return
    const next = await run(() => deleteEmailRecipient(r.id), 'Lista excluída.')
    if (next) setStatus(next)
  }

  return (
    <div className="email-config">
      <section className="email-card">
        <div className="history-title"><div><span>AGENDAMENTO</span><h2>Horários do envio</h2></div></div>
        {!status.smtp.ready && <div className="queue-alert"><ShieldAlert/><div><strong>SMTP sem credenciais</strong><p>O backend ainda não tem SMTP_USER/SMTP_PASS no .env.</p></div></div>}
        <div className="email-times">
          {times.map((t, i) => (
            <div key={i} className="email-time">
              <Clock3/><input type="time" value={t} onChange={e => setTimes(times.map((x, j) => j === i ? e.target.value : x))}/>
              {times.length > 1 && <button onClick={() => setTimes(times.filter((_, j) => j !== i))} title="Remover"><X/></button>}
            </div>
          ))}
          {times.length < 6 && <button className="email-add" onClick={() => setTimes([...times, '17:00'])}><Plus/> Horário</button>}
        </div>
        <label className="email-inline">Manifestos abertos dos últimos
          <select value={windowDays} onChange={e => setWindowDays(Number(e.target.value))}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 10, 15].map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          dias + hoje
        </label>
        <div className="email-actions">
          <button onClick={() => void saveSettings()} disabled={busy}>Salvar horários</button>
          {status.settings.enabled
            ? <button className="danger" onClick={() => void saveSettings(false)} disabled={busy}>Desligar envio automático</button>
            : <button className="primary" onClick={() => void saveSettings(true)} disabled={busy || !status.recipients.some(r => r.enabled)}>Ligar envio automático</button>}
        </div>
        <p className="email-foot">
          Remetente: {status.smtp.fromName} &lt;{status.smtp.from}&gt; via {status.smtp.host}:{status.smtp.port}.
          {status.settings.updatedBy && <> Última alteração: {status.settings.updatedBy} em {brDateTime(status.settings.updatedAt)}.</>}
          {' '}Ao ligar ou mudar horários, horários que já passaram hoje não disparam.
        </p>
      </section>

      <section className="email-card">
        <div className="history-title">
          <div><span>DESTINATÁRIOS</span><h2>Para quem o e-mail é enviado</h2></div>
          <div className="email-head-actions">
            {lastSend && <button className="queue-print" onClick={fromLastSend} title={lastSend.to_list.join(', ')}><History/> Criar lista com o último envio</button>}
            <button className="email-new" onClick={() => edit()}><Plus/> Nova lista</button>
          </div>
        </div>
        <div className="email-howto">
          <strong>Como cada lista recebe</strong>
          <ul>
            <li>Um e-mail <b>todo dia</b> em cada horário acima ({status.settings.times.join(' e ')}), <b>só enquanto o envio automático estiver ligado</b> e a lista estiver ativa.</li>
            <li><b>Grupo de frota</b>: com um grupo escolhido, o e-mail inteiro (resumo, lista e planilha) traz só as placas desse grupo. "Toda a frota" manda todas as placas, inclusive terceiros na planilha.</li>
            <li><b>Filiais</b>: nenhuma marcada = todas as filiais.</li>
            <li>Antes de ligar, use <b>Prévia e teste</b> e escolha a lista: o teste sai igual ao que ela vai receber.</li>
          </ul>
          {!groupSupport && <p className="email-warn">O backend ainda não tem o campo de grupo por lista: atualize a API para filtrar o e-mail pelo grupo.</p>}
        </div>
        {!status.recipients.length && editing === null && <div className="queue-empty">Nenhuma lista cadastrada. Crie uma para ligar o envio.</div>}
        {status.recipients.map(r => editing === r.id ? null : (
          <div key={r.id} className={`email-recipient ${r.enabled ? '' : 'paused'}`}>
            <div><strong>{r.name}</strong><span>{branchLabel(r.branches)}{groupSupport && <> · <b>{r.fleetGroupName || groupLabel(status, r.fleetGroupId)}</b></>}</span></div>
            <div><small>Para</small><span>{r.to}</span></div>
            <div><small>Cópia</small><span>{r.cc.length ? r.cc.join(', ') : '—'}</span></div>
            <div className="email-recipient-actions">
              <button className="email-send-now" onClick={() => void sendNow(r)}
                disabled={busy || !status.smtp.ready || r.cc.length + 1 > 5 || status.tests.today >= status.tests.limit}
                title={r.cc.length + 1 > 5 ? 'O envio imediato aceita até 5 e-mails. Use Prévia e teste com alguns deles.'
                  : status.tests.today >= status.tests.limit ? `Limite de ${status.tests.limit} envios de teste por dia atingido.`
                  : `Manda agora para ${[r.to, ...r.cc].join(', ')} (assunto com [TESTE]). Testes hoje: ${status.tests.today}/${status.tests.limit}.`}>
                <Send/> Enviar agora
              </button>
              <button onClick={() => void toggleRecipient(r)} disabled={busy}>{r.enabled ? 'Pausar' : 'Ativar'}</button>
              <button onClick={() => edit(r)}>Editar</button>
              <button className="danger" onClick={() => void remove(r)} disabled={busy}><Trash2/></button>
            </div>
          </div>
        ))}
        {editing !== null && (
          <form className="email-form" onSubmit={e => { e.preventDefault(); void saveRecipient() }}>
            <label>Nome da lista<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Operação RJ" required/></label>
            <label>Para (e-mail principal)<input type="email" value={form.to} onChange={e => setForm({ ...form, to: e.target.value })} placeholder="nome@transmassa.com.br" required/></label>
            {groupSupport && (
              <label className="wide">Grupo de frota (quais placas entram no e-mail)
                <select value={form.fleetGroupId ?? ''} onChange={e => setForm({ ...form, fleetGroupId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Toda a frota (todas as placas)</option>
                  {status.fleetGroups!.map(g => <option key={g.id} value={g.id}>{g.name}{g.isDefault ? ' (padrão)' : ''}</option>)}
                </select>
              </label>
            )}
            <label className="wide">Cópia (separe por vírgula ou linha)<textarea value={form.cc} onChange={e => setForm({ ...form, cc: e.target.value })} placeholder="a@transmassa.com.br, b@transmassa.com.br"/></label>
            <div className="wide email-branches">
              <span>Filiais</span>
              {BRANCH_OPTIONS.map(b => (
                <label key={b.code} className="email-check">
                  <input type="checkbox" checked={form.branches.includes(b.code)}
                    onChange={e => setForm({ ...form, branches: e.target.checked ? [...form.branches, b.code] : form.branches.filter(x => x !== b.code) })}/>
                  {b.code} · {b.name}
                </label>
              ))}
              <label className="email-check"><input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })}/> Lista ativa</label>
            </div>
            <div className="wide email-actions">
              <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
              <button type="submit" className="primary" disabled={busy}>Salvar lista</button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}

// ---------------------------------------------------------- Prévia / teste
function PreviewTab({ status, busy, run, reload }: { status: EmailReportsStatus; busy: boolean; run: Runner; reload: () => Promise<void> }) {
  const [branches, setBranches] = useState<EmailBranch[]>(defaultBranches)
  const [groupId, setGroupId] = useState<number | null>(() => defaultGroupId(status))
  const [recipientId, setRecipientId] = useState<number | ''>(() => status.recipients.find(r => r.enabled)?.id ?? '')
  const groupSupport = Array.isArray(status.fleetGroups)
  const [to, setTo] = useState('')
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null)
  const [loading, setLoading] = useState(false)

  const selectedList = status.recipients.find(r => r.id === recipientId)
  const effectiveBranches = selectedList ? selectedList.branches : branches
  const effectiveGroup = !groupSupport ? null : selectedList ? selectedList.fleetGroupId ?? null : groupId

  const loadPreview = useCallback(async () => {
    setLoading(true)
    try { setPreview(await getEmailPreview(effectiveBranches, effectiveGroup)) } catch { setPreview(null) } finally { setLoading(false) }
  }, [effectiveBranches.join(','), effectiveGroup])
  useEffect(() => { void loadPreview() }, [loadPreview])

  async function test() {
    const list = to.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean)
    const result = await run(() => sendEmailTest({ to: list, recipientId: recipientId || undefined, branches: effectiveBranches, ...(groupSupport && !selectedList ? { fleetGroupId: effectiveGroup } : {}) }))
    if (result) await run(async () => { await reload(); return true }, `Teste enviado para ${result.to.join(', ')} com ${result.manifests} manifestos. Confira a caixa de entrada (e o spam).`)
  }

  return (
    <div className="email-preview">
      <section className="email-card">
        <div className="history-title"><div><span>ENVIO DE TESTE</span><h2>Mandar um e-mail de teste agora</h2></div></div>
        <label className="email-inline">Conteúdo igual ao da lista
          <select value={recipientId} onChange={e => setRecipientId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">— escolher filiais manualmente —</option>
            {status.recipients.map(r => <option key={r.id} value={r.id}>{r.name} ({branchLabel(r.branches)}{groupSupport ? ` · ${r.fleetGroupName || groupLabel(status, r.fleetGroupId)}` : ''})</option>)}
          </select>
        </label>
        {!selectedList && groupSupport && (
          <label className="email-inline">Grupo de frota
            <select value={groupId ?? ''} onChange={e => setGroupId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Toda a frota</option>
              {status.fleetGroups!.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
        )}
        {!selectedList && (
          <div className="email-branches">
            <span>Filiais</span>
            {BRANCH_OPTIONS.map(b => (
              <label key={b.code} className="email-check">
                <input type="checkbox" checked={branches.includes(b.code)} onChange={e => setBranches(e.target.checked ? [...branches, b.code] : branches.filter(x => x !== b.code))}/>
                {b.code}
              </label>
            ))}
            <small>(nenhuma = todas)</small>
          </div>
        )}
        <label className="email-inline wide-input">Enviar teste para
          <input value={to} onChange={e => setTo(e.target.value)} placeholder="seu@email.com (até 5, separados por vírgula)"/>
        </label>
        <div className="email-actions">
          <button className="primary" onClick={() => void test()} disabled={busy || !to.trim() || !status.smtp.ready}><Send/> {busy ? 'Enviando...' : 'Enviar teste'}</button>
          <button onClick={() => void run(checkEmailSmtp, 'Conexão com o SMTP OK (login aceito). Nenhum e-mail foi enviado.')} disabled={busy}>Testar conexão SMTP</button>
          <span className="email-foot">Testes hoje: {status.tests.today}/{status.tests.limit}. O assunto vem com [TESTE]; não conta como envio do horário.</span>
        </div>
      </section>

      <section className="email-card">
        <div className="history-title">
          <div><span>PRÉVIA</span><h2>{preview?.subject || 'Carregando prévia...'}</h2></div>
          <button className="queue-print" onClick={() => void loadPreview()} disabled={loading}><RefreshCw className={loading ? 'spin' : ''}/> Atualizar prévia</button>
        </div>
        {preview
          ? <iframe className="email-frame" title="Prévia do e-mail" srcDoc={preview.html} sandbox=""/>
          : <div className="queue-empty">{loading ? 'Montando a prévia...' : 'Não foi possível montar a prévia.'}</div>}
        <p className="email-foot">Anexo: planilha .xlsx com as abas "Manifestos abertos", "Serviços por grupo" e "Veículos". {effectiveGroup != null ? `Só placas do grupo ${groupLabel(status, effectiveGroup)}.` : 'Toda a frota: inclui placas sem filial/terceiros.'}</p>
      </section>
    </div>
  )
}

// ---------------------------------------------------------- Histórico
function HistoryTab({ status }: { status: EmailReportsStatus }) {
  const names = new Map(status.recipients.map(r => [r.id, r.name]))
  return (
    <div className="queue-board email-history">
      <div className="email-hrow head"><span>Quando</span><span>Tipo</span><span>Lista</span><span>Destinatários</span><span>Situação</span><span>Manifestos</span><span>Erro</span></div>
      {!status.history.length && <div className="queue-empty">Nenhum envio ainda.</div>}
      {status.history.map(h => (
        <div className="email-hrow" key={h.id}>
          <span>{h.kind === 'scheduled' ? `${brDate(h.slot_date)} ${h.slot_time}` : brDateTime(h.started_at)}</span>
          <span>{h.kind === 'scheduled' ? 'Horário' : `Teste${h.requested_by ? ` · ${h.requested_by}` : ''}`}</span>
          <span>{h.recipient_id ? names.get(h.recipient_id) || `#${h.recipient_id}` : '—'}</span>
          <span className="dest">{h.to_list.join(', ')}</span>
          <span className={`email-status s-${h.status}`}>{statusText[h.status] || h.status}{h.attempts > 1 ? ` (${h.attempts}x)` : ''}</span>
          <span>{h.manifests ?? '—'}</span>
          <span className="dest">{h.error || ''}</span>
        </div>
      ))}
    </div>
  )
}
