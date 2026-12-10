import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

let fallbackUidCounter = 0

/**
 * Generates a unique ID safely even on non-HTTPS LAN IPs or older Android WebViews
 * where `crypto.randomUUID` is unavailable.
 */
export function createSafeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  fallbackUidCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${fallbackUidCounter.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}
