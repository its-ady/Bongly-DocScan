export type DocId = 'aadhaar' | 'voter' | 'pan' | 'ration' | 'others' | 'image-tools'

export type ExportSize =
  | 'original'
  | 'under300'
  | 'under200'
  | 'under100'
  | 'under50'

export interface DocConfig {
  id: DocId
  name: string
  sides: ('front' | 'back')[]
  description: string
}

export interface OtherImage {
  id: string
  src: string
  x: number
  y: number
  w: number
  h: number
}

export interface DocData {
  // data URLs of the cropped images, indexed by side order
  front?: string
  back?: string
  // Cropped and arranged images for the Others Docs A4 document.
  images?: OtherImage[]
  // Locked print spec ID selected on the Passport Photo crop screen (e.g. '35x45', '31x39', 'free').
  passportSpecId?: string
  // Uncropped source image for Passport Photo so Recrop preserves the full original frame.
  passportOriginalSrc?: string
}

export type DocStore = Record<DocId, DocData>

export const DOC_CONFIGS: DocConfig[] = [
  {
    id: 'aadhaar',
    name: 'Aadhaar Card',
    sides: ['front', 'back'],
    description: 'Front & back',
  },
  {
    id: 'voter',
    name: 'Voter Card',
    sides: ['front', 'back'],
    description: 'Front & back',
  },
  {
    id: 'pan',
    name: 'PAN Card',
    sides: ['front'],
    description: 'Single side',
  },
  {
    id: 'ration',
    name: 'Ration Card',
    sides: ['front', 'back'],
    description: 'Front & back',
  },
  {
    id: 'others',
    name: 'Others Docs',
    sides: ['front'],
    description: 'Arrange multiple photos on A4',
  },
  {
    id: 'image-tools',
    name: 'Passport Photo',
    sides: ['front'],
    description: 'Crop, resize & print Passport Photo Sheet (4×6 / A5 / A4)',
  },
]

export const EXPORT_SIZE_OPTIONS: { value: ExportSize; label: string; maxKB: number | null }[] = [
  { value: 'original', label: 'Original (best quality)', maxKB: null },
  { value: 'under300', label: 'Under 300 KB', maxKB: 300 },
  { value: 'under200', label: 'Under 200 KB', maxKB: 200 },
  { value: 'under100', label: 'Under 100 KB', maxKB: 100 },
  { value: 'under50', label: 'Under 50 KB', maxKB: 50 },
]

export function maxKBForExportSize(size: ExportSize): number | null {
  return EXPORT_SIZE_OPTIONS.find((option) => option.value === size)?.maxKB ?? null
}

/**
 * Universal hard byte ceiling: always at least 2 KB (2,048 bytes) below BOTH
 * decimal KB (1000-byte) and binary KiB (1024-byte) limits so portals never reject a file.
 */
export function safeByteCeiling(targetBytes: number): number {
  const decimalTarget = Math.floor((targetBytes / 1024) * 1000)
  return Math.max(2048, Math.min(targetBytes - 2048, decimalTarget - 2048))
}

/** The export ceiling always leaves at least a 2 KB safety margin below the selected setting. */
export function exportByteLimit(size: ExportSize): number | null {
  const maxKB = maxKBForExportSize(size)
  return maxKB === null ? null : safeByteCeiling(maxKB * 1024)
}

export function getDocConfig(id: DocId): DocConfig {
  return DOC_CONFIGS.find((d) => d.id === id)!
}

export function isDocComplete(config: DocConfig, data: DocData | undefined): boolean {
  if (!data) return false
  if (config.id === 'others') return Boolean(data.images?.length)
  // Image Tools is a single exported image. Accept either side for backwards
  // compatibility with sessions saved before it became a dedicated tool.
  if (config.id === 'image-tools') return Boolean(data.front || data.back)
  return config.sides.every((side) => Boolean(data[side]))
}
