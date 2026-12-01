export type Mode = 'sale' | 'receipt' | 'expense' | 'packing' | 'hours' | 'credit'
export type DocumentConfig = {
  id: string
  prefix: string
  from: string
  to: string
  due?: string
  mode?: Mode
}
export const documents: DocumentConfig[] = [
  { id: 'invoice-generator', prefix: 'INV', from: 'From', to: 'Bill to', due: 'Payment due' },
  { id: 'receipt-generator', prefix: 'RCT', from: 'Issued by', to: 'Received from', mode: 'receipt' },
  { id: 'quote-generator', prefix: 'EST', from: 'Prepared by', to: 'Prepared for', due: 'Valid through' },
  { id: 'bill-generator', prefix: 'BILL', from: 'From', to: 'Billed to', due: 'Payment due' },
  { id: 'expense-report', prefix: 'EXP', from: 'Submitted by', to: 'Submitted to', mode: 'expense' },
  { id: 'packing-slip', prefix: 'PACK', from: 'Shipped by', to: 'Ship to', mode: 'packing' },
  { id: 'invoice-hours', prefix: 'TIME', from: 'From', to: 'Bill to', due: 'Payment due', mode: 'hours' },
  { id: 'purchase-order', prefix: 'PO', from: 'Buyer', to: 'Supplier', due: 'Required by' },
  { id: 'proforma-invoice', prefix: 'PRO', from: 'Seller', to: 'Buyer', due: 'Valid through' },
  { id: 'credit-note', prefix: 'CR', from: 'Issued by', to: 'Credit to', mode: 'credit' },
]
