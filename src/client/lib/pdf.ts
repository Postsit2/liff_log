import { jsPDF } from 'jspdf'
import type { TeamReport } from '../../shared/types'

const SHIFT_LABELS: Record<string, string> = {
  standard: 'มาตรฐาน',
  back: 'หลังร้าน',
  cashier_am: 'แคชเชียร์เช้า',
  cashier_pm: 'แคชเชียร์บ่าย',
  cleaner: 'แม่บ้าน',
  manager: 'ผู้จัดการ',
  owner: 'เจ้าของ/ผู้ดูแล',
}

const STATUS_LABELS: Record<string, string> = {
  'on-time': 'ตรงเวลา',
  late: 'สาย',
  absent: 'ขาด',
  leave: 'ลา',
  off: 'หยุด',
  pending: 'ยังไม่ลง',
}

function shiftRange(shift: string | null, workStart: string): string | null {
  const key = shift ?? 'standard'
  if (key === 'owner') return null
  const fixed: Record<string, { start: string; forcedOut: string | null }> = {
    back: { start: '05:30', forcedOut: '12:00' },
    cashier_am: { start: '05:30', forcedOut: '16:00' },
    cashier_pm: { start: '10:00', forcedOut: '20:00' },
    cleaner: { start: '10:00', forcedOut: '16:00' },
    manager: { start: '05:00', forcedOut: '20:00' },
  }
  if (key === 'standard') return `${workStart} -`
  const cfg = fixed[key]
  if (!cfg) return null
  return cfg.forcedOut ? `${cfg.start} - ${cfg.forcedOut}` : `${cfg.start} -`
}

function formatClock(at: number | null): string {
  if (!at) return '—'
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatDay(day: string): string {
  // day like "2026-12-01" -> "1 ธ.ค."
  const [y, m, d] = day.split('-')
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  return `${Number(d)} ${months[Number(m) - 1]}`
}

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

    let y = 40
    ctx.font = 'bold 22px sans-serif'
    ctx.fillText(`บัตรตอก · ${member.name}`, 40, y)
    y += 28
    ctx.font = '12px sans-serif'
    ctx.fillStyle = '#6b7280'
    const sr = shiftRange(member.shift, report.workStart)
    ctx.fillText(
      `${member.id} · กะ: ${SHIFT_LABELS[member.shift ?? 'standard'] ?? member.shift}${sr ? ` (${sr})` : ''}`,
      40,
      y,
    )
    y += 18
    ctx.fillText(`เดือน ${report.month} · วันทำงาน ${member.month.days} วัน`, 40, y)
    y += 22
    ctx.fillStyle = '#111827'

    // table header
    const cols = { day: 40, in: 260, out: 360, min: 470, status: 560 }
    ctx.font = 'bold 11px sans-serif'
    ctx.fillStyle = '#374151'
    ctx.fillText('วัน', cols.day, y)
    ctx.fillText('เข้า', cols.in, y)
    ctx.fillText('ออก', cols.out, y)
    ctx.fillText('นาที', cols.min, y)
    ctx.fillText('สถานะ', cols.status, y)
    y += 6
    ctx.strokeStyle = '#e5e7eb'
    ctx.beginPath()
    ctx.moveTo(40, y)
    ctx.lineTo(canvasWidth - 40, y)
    ctx.stroke()
    y += 8

    ctx.font = '11px sans-serif'
    ctx.fillStyle = '#111827'
    for (const d of member.monthDays) {
      ctx.fillText(formatDay(d.day), cols.day, y)
      ctx.fillText(formatClock(d.inAt), cols.in, y)
      ctx.fillText(formatClock(d.outAt), cols.out, y)
      ctx.fillText(String(d.minutes), cols.min, y)
      ctx.fillText(STATUS_LABELS[d.status] ?? d.status, cols.status, y)
      y += 18
      if (y > canvasHeight - 80) break
    }

    y += 6
    ctx.font = 'bold 11px sans-serif'
    ctx.fillStyle = '#374151'
    ctx.fillText(`รวมนาที: ${member.month.minutes}  ·  OT: ${member.month.otMinutes}  ·  วันที่ลง: ${member.month.days}`, 40, y)
    y += 18
    ctx.font = '9px sans-serif'
    ctx.fillStyle = '#9ca3af'
    ctx.fillText(`v${report.date}`, 40, y)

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
