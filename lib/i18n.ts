import type { DocId, ExportSize } from '@/lib/types'

export interface Translations {
  tagline: string
  homeSubtitle: string
  customerName: string
  customerNamePlaceholder: string
  customerNameHint: string
  startSession: string
  footerPrivacy: string
  recentCustomers: string
  resume: string
  deleteCustomer: string
  deleteCustomerDesc: string
  docsDone: (done: number, total: number) => string
  customer: string
  editName: string
  saveName: string
  documents: string
  exportSize: string
  exportAll: string
  settings: string
  back: string
  defaultExportSize: string
  defaultExportSizeDesc: string
  autoEnhanceTitle: string
  autoEnhanceDesc: string
  storageTitle: string
  storageDesc: string
  clearAllHistory: string
  clearAllHistoryDesc: string
  installApp: string
  installAppDesc: string
  share: string
  print: string
  download: string
  downloadPdf: string
  downloadImage: string
  passportSheet: string
  preview: string
  retake: string
  scan: string
  front: string
  backSide: string
  photo: string
  switchCustomer: string
  switchCustomerDesc: string
  keepAndSwitch: string
  deleteSessionNow: string
  cancel: string
  clearDoc: string
  clearDocDesc: string
  cameraError: string
  cameraGuide: string
  cropGuide: string
  previewGuide: string
  docNames: Record<DocId, string>
  docDescriptions: Record<DocId, string>
  exportSizeLabels: Record<ExportSize, string>
}

export const STRINGS: Translations = {
  tagline: 'Offline Scanner',
  homeSubtitle: 'Scan ID cards & Passport Photos to PDF.',
  customerName: 'Customer name',
  customerNamePlaceholder: 'e.g. Rahul Das',
  customerNameHint: 'Used in file names.',
  startSession: 'Start Session',
  footerPrivacy: '100% offline. Saved on device.',
  recentCustomers: 'Recent Customers',
  resume: 'Open',
  deleteCustomer: 'Delete customer',
  deleteCustomerDesc: 'Remove this customer and all scans?',
  docsDone: (done, total) => `${done}/${total} done`,
  customer: 'Customer',
  editName: 'Edit name',
  saveName: 'Save',
  documents: 'Documents',
  exportSize: 'Max size',
  exportAll: 'Export All',
  settings: 'Settings',
  back: 'Back',
  defaultExportSize: 'Default export size',
  defaultExportSizeDesc: 'Max file size for PDF & photo exports.',
  autoEnhanceTitle: 'Auto Color Enhance',
  autoEnhanceDesc: 'Auto-clean color & text after capture.',
  storageTitle: 'Saved Customers & Storage',
  storageDesc: 'Reopen recent customers anytime.',
  clearAllHistory: 'Clear All History',
  clearAllHistoryDesc: 'Delete all saved customers?',
  installApp: 'Install App',
  installAppDesc: 'Add shortcut to home screen.',
  share: 'Share',
  print: 'Print',
  download: 'Download',
  downloadPdf: 'PDF',
  downloadImage: 'Photo',
  passportSheet: 'Passport Sheet',
  preview: 'Preview',
  retake: 'Retake',
  scan: 'Scan',
  front: 'Front',
  backSide: 'Back',
  photo: 'Photo',
  switchCustomer: 'Switch customer?',
  switchCustomerDesc: 'Scans stay saved in Recent Customers.',
  keepAndSwitch: 'Save & Switch',
  deleteSessionNow: 'Delete & Exit',
  cancel: 'Cancel',
  clearDoc: 'Clear',
  clearDocDesc: 'Remove scans for this document?',
  cameraError: 'Camera off. Allow access or use Gallery.',
  cameraGuide: 'Fit inside frame',
  cropGuide: 'Set 4 corners on edges',
  previewGuide: 'Looks good?',
  docNames: {
    aadhaar: 'Aadhaar Card',
    voter: 'Voter Card',
    pan: 'PAN Card',
    ration: 'Ration Card',
    others: 'Others Docs',
    'image-tools': 'Passport Photo',
  },
  docDescriptions: {
    aadhaar: 'Front & back',
    voter: 'Front & back',
    pan: 'Single side',
    ration: 'Front & back',
    others: 'Multiple on A4',
    'image-tools': 'Crop & A4 / 4×6 sheet',
  },
  exportSizeLabels: {
    original: 'Original (Best)',
    under300: 'Under 300 KB',
    under200: 'Under 200 KB',
    under100: 'Under 100 KB',
    under50: 'Under 50 KB',
  },
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1000) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}
