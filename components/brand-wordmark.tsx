import { cn } from '@/lib/utils'

interface BrandWordmarkProps {
  className?: string
}

/**
 * Reusable Next DocScan wordmark highlighting the brand initials:
 * N (Primary Blue #091DBD), D (Accent Orange #DB7532), S (Success Green #029E76).
 */
export function BrandWordmark({ className }: BrandWordmarkProps) {
  return (
    <span
      aria-label="Next DocScan"
      className={cn('inline-flex items-baseline font-bold tracking-tight text-[#141413]', className)}
    >
      <span aria-hidden="true">
        <span className="text-[#091DBD]">N</span>ext{' '}
        <span className="text-[#DB7532]">D</span>oc
        <span className="text-[#029E76]">S</span>can
      </span>
    </span>
  )
}
