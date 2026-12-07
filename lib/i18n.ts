import type { DocId, ExportSize } from '@/lib/types'

export type AppLanguage = 'en' | 'bn'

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
  languageLabel: string
  languageDesc: string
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

export const TRANSLATIONS: Record<AppLanguage, Translations> = {
  en: {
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
    languageLabel: 'Language',
    languageDesc: 'Choose English or Bengali.',
    autoEnhanceTitle: 'Auto Color Enhance',
    autoEnhanceDesc: 'Auto-clean color & text after capture.',
    storageTitle: 'Saved Customers',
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
  },
  bn: {
    tagline: 'অফলাইন স্ক্যানার',
    homeSubtitle: 'কার্ড ও পাসপোর্ট ফটো স্ক্যান করে PDF বানান।',
    customerName: 'কাস্টমারের নাম',
    customerNamePlaceholder: 'যেমন: রাহুল দাস',
    customerNameHint: 'ফাইলের নামে ব্যবহার হবে।',
    startSession: 'শুরু করুন',
    footerPrivacy: '১০০% অফলাইন। ফোনেই সেভ হয়।',
    recentCustomers: 'সাম্প্রতিক কাস্টমার',
    resume: 'খুলুন',
    deleteCustomer: 'কাস্টমার মুছুন',
    deleteCustomerDesc: 'এই কাস্টমারের সব স্ক্যান মুছবেন?',
    docsDone: (done, total) => `${done}/${total} সম্পন্ন`,
    customer: 'কাস্টমার',
    editName: 'নাম এডিট',
    saveName: 'সেভ',
    documents: 'ডকুমেন্ট',
    exportSize: 'সাইজ',
    exportAll: 'সব ডাউনলোড করুন',
    settings: 'সেটিংস',
    back: 'ফিরুন',
    defaultExportSize: 'এক্সপোর্ট সাইজ',
    defaultExportSizeDesc: 'PDF ও ছবির সর্বোচ্চ সাইজ।',
    languageLabel: 'ভাষা',
    languageDesc: 'English বা বাংলা বেছে নিন।',
    autoEnhanceTitle: 'অটো কালার এনহ্যান্স',
    autoEnhanceDesc: 'ছবির রঙ ও লেখা অটো পরিষ্কার করবে।',
    storageTitle: 'সেভ করা কাস্টমার',
    storageDesc: 'পুরোনো কাস্টমার যেকোনো সময় খুলুন।',
    clearAllHistory: 'সব হিস্ট্রি মুছুন',
    clearAllHistoryDesc: 'সব সেভ করা কাস্টমার মুছবেন?',
    installApp: 'অ্যাপ ইনস্টল',
    installAppDesc: 'হোম স্ক্রিনে যোগ করুন।',
    share: 'শেয়ার',
    print: 'প্রিন্ট',
    download: 'ডাউনলোড',
    downloadPdf: 'PDF',
    downloadImage: 'ফটো',
    passportSheet: 'পাসপোর্ট শিট',
    preview: 'প্রিভিউ',
    retake: 'আবার',
    scan: 'স্ক্যান',
    front: 'সামনে',
    backSide: 'পিছনে',
    photo: 'ফটো',
    switchCustomer: 'কাস্টমার বদলাবেন?',
    switchCustomerDesc: 'স্ক্যানগুলো হিস্ট্রিতে সেভ থাকবে।',
    keepAndSwitch: 'সেভ করে বের হন',
    deleteSessionNow: 'মুছে বের হন',
    cancel: 'বাতিল',
    clearDoc: 'মুছুন',
    clearDocDesc: 'এই ডকুমেন্টের ছবি মুছবেন?',
    cameraError: 'ক্যামেরা বন্ধ। পারমিশন দিন বা গ্যালারি থেকে নিন।',
    cameraGuide: 'ফ্রেমের ভেতর রাখুন',
    cropGuide: '৪ কোণা ঠিক করে নিন',
    previewGuide: 'ঠিক আছে?',
    docNames: {
      aadhaar: 'আধার কার্ড',
      voter: 'ভোটার কার্ড',
      pan: 'প্যান কার্ড',
      ration: 'রেশন কার্ড',
      others: 'অন্যান্য ডকুমেন্ট',
      'image-tools': 'পাসপোর্ট ফটো',
    },
    docDescriptions: {
      aadhaar: 'সামনে ও পিছনে',
      voter: 'সামনে ও পিছনে',
      pan: 'একদিক',
      ration: 'সামনে ও পিছনে',
      others: 'একাধিক ছবি A4-এ',
      'image-tools': 'ক্রপ ও A4 / 4×6 শিট',
    },
    exportSizeLabels: {
      original: 'অরিজিনাল (সেরা)',
      under300: '300 KB এর নিচে',
      under200: '200 KB এর নিচে',
      under100: '100 KB এর নিচে',
      under50: '50 KB এর নিচে',
    },
  },
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1000) return `${Math.round(kb)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}
