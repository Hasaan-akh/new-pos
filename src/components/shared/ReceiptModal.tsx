import { Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatDateTime, formatMoney, formatQty, humanizeLabel } from '../../lib/format';
import type { SaleDetail } from '../../types/pos';
import { Button, Modal } from '../ui/Primitives';

export function ReceiptModal({
  open,
  sale,
  onClose,
}: {
  open: boolean;
  sale: SaleDetail | null;
  onClose: () => void;
}) {
  const { store, user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  if (!sale) return null;

  return (
    <Modal open={open} title={`Receipt ${sale.invoiceNumber}`} onClose={onClose} size="md">
      <div className="printable-receipt rounded-md border border-[#e4e7ec] bg-white p-5">
        <div className="border-b border-dashed border-[#d0d5dd] pb-3 text-center">
          <p className="text-base font-semibold text-[#111827]">{store.storeName}</p>
          <p className="mt-0.5 text-xs text-[#525d6d] font-mono tabular-nums">
            {sale.invoiceNumber}
          </p>
          <p className="mt-0.5 text-xs text-[#525d6d]">{formatDateTime(sale.createdAt)}</p>
        </div>

        <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-[#374151]">
          <span>Customer: {sale.customerName ?? 'Walk-in Customer'}</span>
          <span>Payment: {humanizeLabel(sale.paymentMode)}</span>
        </div>

        <table className="mt-4 w-full text-xs">
          <thead>
            <tr className="border-b border-[#e4e7ec] text-left text-[#525d6d]">
              <th className="py-2 font-medium">Item</th>
              <th className="py-2 text-right font-medium">Qty</th>
              <th className="py-2 text-right font-medium">Rate</th>
              <th className="py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef0f3]">
            {sale.items.map((item) => (
              <tr key={item.saleItemId}>
                <td className="py-2 pr-2">
                  <div className="font-medium text-[#111827]">
                    {item.productName ?? `Product #${item.productId}`}
                  </div>
                  <div className="text-[11px] text-[#667085] font-mono">
                    Batch {item.batchNumber}
                  </div>
                </td>
                <td className="py-2 text-right font-mono tabular-nums text-[#374151]">
                  {formatQty(item.quantitySold, item.unitOfMeasure)}
                </td>
                <td className="py-2 text-right font-mono tabular-nums text-[#374151]">
                  {item.unitSellingPrice.toFixed(2)}
                </td>
                <td className="py-2 text-right font-mono tabular-nums font-medium text-[#111827]">
                  {item.totalPrice.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 space-y-1.5 border-t border-dashed border-[#d0d5dd] pt-3 text-xs">
          <div className="flex justify-between text-[#374151]">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">
              {formatMoney(sale.subtotalAmount, store.currency)}
            </span>
          </div>
          {sale.discountAmount > 0 && (
            <div className="flex justify-between text-[#374151]">
              <span>Discount</span>
              <span className="font-mono tabular-nums">
                -{formatMoney(sale.discountAmount, store.currency)}
              </span>
            </div>
          )}
          <div className="flex justify-between pt-1.5 border-t border-[#e4e7ec] text-sm font-semibold text-[#111827]">
            <span>Net total</span>
            <span className="font-mono tabular-nums">
              {formatMoney(sale.netAmount, store.currency)}
            </span>
          </div>
          <div className="flex justify-between text-[#374151]">
            <span>Cash paid</span>
            <span className="font-mono tabular-nums">
              {formatMoney(sale.cashPaid, store.currency)}
            </span>
          </div>
          {sale.khataAmount > 0 && (
            <div className="flex justify-between text-[#92400e] font-medium">
              <span>Charged to khata</span>
              <span className="font-mono tabular-nums">
                {formatMoney(sale.khataAmount, store.currency)}
              </span>
            </div>
          )}
          {sale.customerRunningBalance !== undefined && sale.customerRunningBalance !== null && (
            <div className="flex justify-between text-[#525d6d]">
              <span>Updated khata balance</span>
              <span className="font-mono tabular-nums">
                {formatMoney(sale.customerRunningBalance, store.currency)}
              </span>
            </div>
          )}
        </div>

        {isAdmin && sale.grossProfit !== undefined && (
          <div className="no-print mt-4 border-t border-[#e4e7ec] pt-3 text-xs flex justify-between text-[#525d6d]">
            <span>Cost: <span className="font-mono tabular-nums">{formatMoney(sale.totalCost ?? 0, store.currency)}</span></span>
            <span>Gross profit: <span className="font-mono tabular-nums font-medium text-[#166534]">{formatMoney(sale.grossProfit, store.currency)}</span></span>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2 no-print">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
        <Button onClick={() => window.print()}>
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print receipt
        </Button>
      </div>
    </Modal>
  );
}
