import { AlertTriangle, Trash2 } from 'lucide-react'

type ConfirmDialogProps = {
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'default'
  onCancel: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = 'ยกเลิก',
  tone = 'danger',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <div
      className="animate-fade-in fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="animate-card-in w-full max-w-[420px] rounded-[28px] border border-white/90 bg-white/95 p-6 text-center shadow-[0_36px_90px_-28px_rgba(76,29,149,0.55)] backdrop-blur-2xl"
      >
        <span
          className={`mx-auto flex size-14 items-center justify-center rounded-2xl ${
            tone === 'danger'
              ? 'bg-rose-50 text-rose-500'
              : 'bg-[#EDE9FE] text-[#7C3AED]'
          }`}
        >
          {tone === 'danger' ? (
            <AlertTriangle className="size-6" />
          ) : (
            <Trash2 className="size-6" />
          )}
        </span>
        <h2
          id="confirm-title"
          className="mt-4 text-[19px] font-extrabold tracking-[-0.025em] text-slate-900"
        >
          {title}
        </h2>
        <p
          id="confirm-message"
          className="mt-2 text-[13px] leading-[1.8] text-slate-500"
        >
          {message}
        </p>
        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-11 flex-1 items-center justify-center rounded-2xl border border-violet-100 bg-white px-4 text-[13px] font-semibold text-slate-600 transition hover:bg-violet-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`inline-flex h-11 flex-1 items-center justify-center rounded-2xl px-4 text-[13px] font-bold text-white shadow-lg transition-all duration-200 hover:-translate-y-0.5 ${
              tone === 'danger'
                ? 'bg-rose-500 shadow-[0_14px_28px_-14px_rgba(244,63,94,0.9)] hover:bg-rose-600'
                : 'bg-linear-to-r from-[#7C3AED] to-[#9366F3] shadow-[0_14px_28px_-14px_rgba(124,58,237,0.9)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
