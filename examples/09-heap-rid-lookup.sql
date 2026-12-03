-- title: Heap with RID lookup
-- description: Payments is a heap. The nonclustered index is used for the seek and the remaining columns come from RID lookups.
SELECT pay.PaymentId, pay.PaidAt, pay.Method, pay.Amount
FROM dbo.Payments AS pay
WHERE pay.OrderId BETWEEN 150000 AND 150040
  AND pay.Method = 'Card';
