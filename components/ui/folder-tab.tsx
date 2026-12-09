'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface FolderTabHeaderProps {
  label: string
  colorHex: string
  rightSlot?: ReactNode
  onTabClick?: () => void
  className?: string
}

/**
 * Physical file-folder index tab matching the Option 3 mockup:
 * rounded top-left corner, crisp angled right slope with smooth concave fillet,
 * and a tucked lip that cradles the rounded white front card cleanly.
 */
export function FolderTabHeader({
  label,
  colorHex,
  rightSlot,
  onTabClick,
  className,
}: FolderTabHeaderProps) {
  const tabInner = (
    <>
      <span
        style={{ backgroundColor: colorHex }}
        className="inline-flex h-10 min-w-0 items-center rounded-tl-[11px] pb-3 pl-3 pr-1 text-[11px] font-bold tracking-tight text-white sm:h-11 sm:pb-3.5 sm:pl-3.5 sm:pr-1.5 sm:text-xs"
      >
        <span className="truncate">{label}</span>
      </span>
      <svg
        viewBox="0 0 26 40"
        preserveAspectRatio="none"
        className="-ml-[1px] h-10 w-6 shrink-0 sm:h-11 sm:w-7"
        aria-hidden="true"
      >
        <path
          d="M0,0 H3 C8.5,0 10.5,2.5 13,9 L19.5,24.5 C20.8,27.2 22.5,28 26,28 V40 H0 Z"
          fill={colorHex}
        />
      </svg>
    </>
  )

  return (
    <div className={cn('relative flex items-end justify-between', className)}>
      {/* Subtle pale stacked back-folder sheet peeking behind the white front card */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-4 rounded-t-xl border-x border-t border-[#e3e7f5] bg-[#eff2f9]/90"
      />

      {onTabClick ? (
        <button
          type="button"
          onClick={onTabClick}
          className="relative z-[1] flex min-w-0 max-w-[78%] items-stretch text-left transition-opacity hover:opacity-95"
        >
          {tabInner}
        </button>
      ) : (
        <div className="relative z-[1] flex min-w-0 max-w-[78%] items-stretch">
          {tabInner}
        </div>
      )}

      {rightSlot && (
        <div className="relative z-[2] mb-3.5 mr-1 flex shrink-0 items-center sm:mb-4">
          {rightSlot}
        </div>
      )}
    </div>
  )
}
