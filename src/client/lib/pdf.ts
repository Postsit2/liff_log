import { jsPDF } from 'jspdf'
import type { TeamReport } from '../../shared/types'

export function downloadReportPdf(report: TeamReport, members?: TeamReport['members']): void {
  const list = members && members.length > 0 ? members : report.members
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const canvasWidth = 794
  const canvasHeight = 1123

  list.forEach((member, index) => {
    if (index > 0) pdf.addPage()
    const canvas = document.createElement('canvas')
    canvas.width = canvasWidth
    canvas.height = canvasHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvasWidth, canvasHeight)
    ctx.fillStyle = '#111827'
    ctx.textBaseline = 'top'
    let y = 48
    ctx.font = 'bold 26px sans-serif'
    ctx.fillText(`รายงานทีม · ${report.date}`, 40, y)
    y += 34
    ctx.font = '14px sans-serif'
    ctx.fillStyle = '#6b7280'
    ctx.fillText(`เดือน ${report.month} · ${member.name}`, 40, y)
    y += 30
    ctx.fillStyle = '#111827'
    ctx.font = 'bold 16px sans-serif'
    ctx.fillText(`${member.name} (${member.id})`, 40, y)
    y += 24
    ctx.font = '13px sans-serif'
    const shiftRange = (() => {
      const key = member.shift ?? 'standard'
      if (key === 'owner') return null
      const fixed: Record<string, { start: string; forcedOut: string | null }> = {
        back: { start: '05:30', forcedOut: '12:00' },
        cashier_am: { start: '05:30', forcedOut: '16:00' },
        cashier_pm: { start: '10:00', forcedOut: '20:00' },
        cleaner: { start: '10:00', forcedOut: '16:00' },
        manager: { start: '05:00', forcedOut: '20:00' },
      }
      if (key === 'standard') return `${report.workStart} -`
      const cfg = fixed[key]
      if (!cfg) return null
      return cfg.forcedOut ? `${cfg.start} - ${cfg.forcedOut}` : `${cfg.start} -`
    })()
    const lines = [
      `กะ: ${member.shift ?? '-'}${shiftRange ? ` (${shiftRange})` : ''}`,
      `เข้างาน: ${member.day.inAt ? new Date(member.day.inAt).toLocaleString('th-TH') : '-'}`,
      `ออกงาน: ${member.day.outAt ? new Date(member.day.outAt).toLocaleString('th-TH') : '-'}`,
      `นาทีวันนี้: ${member.day.minutes} · OT วันนี้: ${member.day.otMinutes}`,
      `นาทีเดือนนี้: ${member.month.minutes} · OT เดือนนี้: ${member.month.otMinutes}`,
      `สถานะ: ${member.status}`,
    ]
    for (const line of lines) {
      ctx.fillText(line, 40, y)
      y += 20
    }
    if (member.day.records.length > 0) {
      y += 6
      ctx.font = 'bold 13px sans-serif'
      ctx.fillText('รายการลงเวลา', 40, y)
      y += 20
      ctx.font = '12px sans-serif'
      for (const record of member.day.records) {
        const text = `${record.kind === 'in' ? 'เข้า' : 'ออก'} · ${new Date(record.at).toLocaleString('th-TH')}${record.photoKey ? ' · มีรูป' : ''}`
        ctx.fillText(text, 56, y)
        y += 18
      }
    }
    const dataUrl = canvas.toDataURL('image/png')
    pdf.addImage(dataUrl, 'PNG', 0, 0, pageWidth, pageHeight)
  })

  const blob = pdf.output('blob')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `team-${report.date}.pdf`
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 40000)
}