'use client'

import { Maximize2, RotateCw, Scan, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'

interface CropToolbarProps {
  onAutoDetect: () => void
  onFullImage: () => void
  onRotate: () => void
  onToggleEnhance?: () => void
  enhanced?: boolean
  showEnhance?: boolean
  rotating?: boolean
  disabled?: boolean
  variant?: 'dark' | 'light'
  className?: string
}

/**
 * Shared crop toolbar (Auto · Full · Rotate · optional Enhance) reused across
 * Document Scanner, Print Studio, and Tool Crop Modal so there is zero duplicated UI.
 */
export function CropToolbar({
  onAutoDetect,
  onFullImage,
  onRotate,
  onToggleEnhance,
  enhanced = false,
  showEnhance = true,
  rotating = false,
  disabled = false,
  variant = 'dark',
  className,
}: CropToolbarProps) {
  const baseBtnClass =
    variant === 'dark'
      ? 'border-white/15 bg-white/10 text-white hover:bg-[#091DBD]'
      : 'border-[#d8dff2] bg-white text-[#141413] hover:border-[#091DBD] hover:bg-[#091DBD]/6 hover:text-[#091DBD]'

  const enhanceBtnClass = enhanced
    ? 'border-[#029E76] bg-[#029E76] text-white shadow-2xs'
    : variant === 'dark'
      ? 'border-white/15 bg-white/10 text-white hover:bg-[#091DBD]'
      : 'border-[#029E76]/45 bg-[#029E76]/8 text-[#016b50] hover:border-[#029E76] hover:bg-[#029E76]/15'

  const showEnhanceBtn = showEnhance && typeof onToggleEnhance === 'function'

  return (
    <div
      className={cn(
        'grid gap-1.5 sm:gap-2',
        showEnhanceBtn ? 'grid-cols-4' : 'grid-cols-3',
        className,
      )}
    >
      <button
        type="button"
        onClick={onAutoDetect}
        disabled={disabled}
        aria-label="Auto detect edges"
        title="Auto Detect"
        className={cn(
          'inline-flex h-9 items-center justify-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 sm:gap-1.5 sm:px-2.5 sm:text-xs',
          baseBtnClass,
        )}
      >
        <Scan className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
        <span>Auto</span>
      </button>

      <button
        type="button"
        onClick={onFullImage}
        disabled={disabled}
        aria-label="Select full image"
        title="Full Image"
        className={cn(
          'inline-flex h-9 items-center justify-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 sm:gap-1.5 sm:px-2.5 sm:text-xs',
          baseBtnClass,
        )}
      >
        <Maximize2 className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
        <span>Full</span>
      </button>

      <button
        type="button"
        onClick={onRotate}
        disabled={disabled}
        aria-label="Rotate 90 degrees"
        title="Rotate 90°"
        className={cn(
          'inline-flex h-9 items-center justify-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 sm:gap-1.5 sm:px-2.5 sm:text-xs',
          baseBtnClass,
        )}
      >
        <RotateCw
          className={cn('h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5', rotating && 'animate-spin')}
        />
        <span>Rotate</span>
      </button>

      {showEnhanceBtn && (
        <button
          type="button"
          onClick={onToggleEnhance}
          disabled={disabled}
          aria-label="Auto color enhance"
          title="Color Enhance"
          aria-pressed={enhanced}
          className={cn(
            'inline-flex h-9 items-center justify-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 sm:gap-1.5 sm:px-2.5 sm:text-xs',
            enhanceBtnClass,
          )}
        >
          <Sparkles className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5" />
          <span>Enhance</span>
        </button>
      )}
    </div>
  )
}
