import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { closeManifest, getFleetMappingGroups, getFleetMappingMembers, type OpenManifestRow } from '../services/api'
import type { FleetMappingGroup } from '../types'

export function errorMessage(error: unknown, fallback: string) {
  const err = error as { response?: { status?: number; data?: { message?: string | string[] } }; message?: string }
  if (err?.response?.status === 404) return 'A rota ainda não está ativa na API. Verifique o deploy do backend.'
  const message = err?.response?.data?.message
  return Array.isArray(message) ? message.join(' · ') : message || err?.message || fallback
}
export const brDate = (iso?: string | null) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—'
export const brDateTime = (value?: string | null) => {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('pt-BR')
}
export const cleanPlate = (v?: string | null) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Grupos de frota cadastrados (tela Grupos de frota) e as placas do grupo escolhido. */
export function useFleetGroupFilter(storageKey: string, onError: (m: string) => void) {
  const [groups, setGroups] = useState<FleetMappingGroup[]>([])
  const [groupId, setGroupId] = useState<'total' | number>(() => {
    const saved = Number(localStorage.getItem(storageKey))
    return Number.isFinite(saved) && saved > 0 ? saved : 'total'
  })
  const [plates, setPlates] = useState<Set<string> | null>(null)

  useEffect(() => {
    getFleetMappingGroups().then(list => setGroups(list.filter(g => g.id !== 'total'))).catch(() => setGroups([]))
  }, [])
  useEffect(() => {
    localStorage.setItem(storageKey, String(groupId))
    if (groupId === 'total') { setPlates(null); return }
    let alive = true
    getFleetMappingMembers(groupId)
      .then(r => { if (alive) setPlates(new Set(r.members.map(m => cleanPlate(m.plate)))) })
      .catch(e => { if (alive) { setPlates(null); setGroupId('total'); onError(errorMessage(e, 'Não foi possível carregar as placas do grupo de frota.')) } })
    return () => { alive = false }
  }, [groupId, storageKey, onError])

  const groupName = groupId === 'total' ? '' : groups.find(g => g.id === groupId)?.name || 'Grupo de frota'
  return { groups, groupId, setGroupId, plates, groupName }
}

export function FleetGroupSelect({ groups, value, onChange }: {
  groups: FleetMappingGroup[]; value: 'total' | number; onChange: (v: 'total' | number) => void
}) {
  return (
    <label className="email-inline">Grupo
      <select value={String(value)} onChange={e => onChange(e.target.value === 'total' ? 'total' : Number(e.target.value))}>
        <option value="total">Toda a frota</option>
        {groups.map(g => <option key={String(g.id)} value={String(g.id)}>{g.name}{g.member_count != null ? ` (${g.member_count})` : ''}</option>)}
      </select>
    </label>
  )
}

/** Modal de confirmação da baixa no painel. */
export function CloseManifestModal({ manifest, onCancel, onDone, onError }: {
  manifest: OpenManifestRow; onCancel: () => void; onDone: (m: OpenManifestRow) => void | Promise<void>; onError: (m: string) => void
}) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit() {
    setSaving(true)
    try { await closeManifest(manifest.id, note.trim()); await onDone(manifest) }
    catch (e) { onError(errorMessage(e, 'Não foi possível dar baixa.')) }
    finally { setSaving(false) }
  }
  return (
    <div className="queue-modal-backdrop" onClick={() => !saving && onCancel()}>
      <form className="queue-modal" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); void submit() }}>
        <div className="queue-modal-heading"><h2>Dar baixa no manifesto {manifest.numero}</h2><button type="button" onClick={onCancel}><X/></button></div>
        <p>{manifest.plate} · {manifest.driver || 'sem motorista'} · {manifest.deliveries} entrega(s) · {manifest.status} desde {brDate(manifest.date)}.</p>
        <p>O manifesto sai da operação ativa do painel e dos próximos e-mails. Lembre de fechar também no ESL.</p>
        <label>Observação (opcional)<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} placeholder="Ex.: entregas concluídas, canhotos recebidos"/></label>
        <div className="queue-modal-actions">
          <button type="button" onClick={onCancel} disabled={saving}>Cancelar</button>
          <button type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Confirmar baixa'}</button>
        </div>
      </form>
    </div>
  )
}
